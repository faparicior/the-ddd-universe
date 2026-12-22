"""
Unsloth LoRA / QLoRA training script for The DDD Universe (02 · Value Objects pilot).

Target hardware:
  - 1x 16-24 GB GPU (Qwen3.5-9B / Qwen3.5-4B / Gemma 4 E4B with 4-bit QLoRA)
  - DGX Spark GB10 (128 GB UMA, PyTorch cu130) or 1x A100 80 GB (BF16 LoRA for 9B or 35B-A3B MoE)
Prerequisites:
    pip install "unsloth[colab-new]" datasets trl
Usage (4-bit QLoRA):
    python scripts/dataset-pilot/training/train-unsloth-qlora.py \
        --model unsloth/Qwen3.5-9B \
        --train scripts/dataset-pilot/out/vo-train-final.jsonl \
        --valid scripts/dataset-pilot/out/vo-valid-final.jsonl \
        --output scripts/dataset-pilot/out/adapters/vo-qwen35-9b
Usage (BF16 LoRA on DGX Spark GB10 128 GB UMA):
    python scripts/dataset-pilot/training/train-unsloth-qlora.py \
        --model unsloth/Qwen4-35B-A3B \
        --bf16-lora \
        --max-seq-length 8192 \
        --output scripts/dataset-pilot/out/adapters/vo-qwen4-35b-a3b
"""

import argparse
from datasets import load_dataset
from trl import SFTConfig, SFTTrainer
from unsloth import FastLanguageModel


def parse_args() -> argparse.Namespace:
    parser = argparse.ArgumentParser(description="Train QLoRA adapter on verified DDD VO dataset")
    parser.add_argument("--model", default="unsloth/Qwen3.5-9B")
    parser.add_argument("--train", default="scripts/dataset-pilot/out/vo-train-final.jsonl")
    parser.add_argument("--valid", default="scripts/dataset-pilot/out/vo-valid-final.jsonl")
    parser.add_argument("--output", default="scripts/dataset-pilot/out/adapters/vo-qwen35-9b")
    parser.add_argument("--bf16-lora", action="store_true", help="Train full BF16 LoRA instead of 4-bit QLoRA (recommended on DGX Spark GB10 128 GB UMA / MoE)")
    parser.add_argument("--max-seq-length", type=int, default=4096)
    parser.add_argument("--epochs", type=float, default=2.0)
    parser.add_argument("--batch-size", type=int, default=2)
    parser.add_argument("--grad-accum", type=int, default=4)
    parser.add_argument("--lr", type=float, default=1e-4)
    parser.add_argument("--rank", type=int, default=32)
    parser.add_argument("--alpha", type=int, default=64)
    parser.add_argument("--export-gguf", action="store_true", help="Also export Q4_K_M GGUF for Ollama / LM Studio")
    return parser.parse_args()


def main() -> None:
    args = parse_args()

    model, tokenizer = FastLanguageModel.from_pretrained(
        model_name=args.model,
        max_seq_length=args.max_seq_length,
        dtype=None,
        load_in_4bit=not args.bf16_lora,
    )

    model = FastLanguageModel.get_peft_model(
        model,
        r=args.rank,
        lora_alpha=args.alpha,
        lora_dropout=0.05,
        target_modules=[
            "q_proj",
            "k_proj",
            "v_proj",
            "o_proj",
            "gate_proj",
            "up_proj",
            "down_proj",
        ],
        bias="none",
        use_gradient_checkpointing="unsloth",
        random_state=20261222,
    )

    data_files = {"train": args.train}
    if args.valid:
        data_files["validation"] = args.valid
    dataset = load_dataset("json", data_files=data_files)

    def format_chat(batch):
        texts = [
            tokenizer.apply_chat_template(msgs, tokenize=False, add_generation_prompt=False)
            for msgs in batch["messages"]
        ]
        return {"text": texts}

    dataset = dataset.map(format_chat, batched=True)

    trainer = SFTTrainer(
        model=model,
        tokenizer=tokenizer,
        train_dataset=dataset["train"],
        eval_dataset=dataset.get("validation"),
        args=SFTConfig(
            dataset_text_field="text",
            max_seq_length=args.max_seq_length,
            per_device_train_batch_size=args.batch_size,
            gradient_accumulation_steps=args.grad_accum,
            num_train_epochs=args.epochs,
            learning_rate=args.lr,
            lr_scheduler_type="cosine",
            warmup_ratio=0.05,
            logging_steps=20,
            eval_strategy="steps" if "validation" in dataset else "no",
            eval_steps=100,
            save_strategy="steps",
            save_steps=200,
            output_dir=args.output,
            seed=20261222,
        ),
    )

    trainer.train()
    model.save_pretrained(args.output)
    tokenizer.save_pretrained(args.output)
    print(f"Saved QLoRA adapter -> {args.output}")

    if args.export_gguf:
        gguf_dir = f"{args.output}-gguf"
        model.save_pretrained_gguf(gguf_dir, tokenizer, quantization_method="q4_k_m")
        print(f"Saved GGUF (Q4_K_M) -> {gguf_dir}")


if __name__ == "__main__":
    main()
