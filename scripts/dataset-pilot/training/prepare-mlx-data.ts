import fs from 'node:fs';
import path from 'node:path';

const SCRIPT_DIR = path.dirname(new URL(import.meta.url).pathname);

function resolveOutDir(): string {
	const args = process.argv.slice(2);
	for (let i = 0; i < args.length; i++) {
		if (args[i] === '--out-dir' && args[i + 1]) {
			return path.resolve(args[i + 1]);
		}
	}
	return process.env.DATASET_OUT_DIR
		? path.resolve(process.env.DATASET_OUT_DIR)
		: path.resolve(SCRIPT_DIR, '..', 'out');
}

const OUT_DIR = resolveOutDir();
const MLX_DIR = path.join(OUT_DIR, 'mlx-data');

const trainSrc = path.join(OUT_DIR, 'vo-train-final.jsonl');
const validSrc = path.join(OUT_DIR, 'vo-valid-final.jsonl');

if (!fs.existsSync(trainSrc)) {
	throw new Error(
		`Packed train file not found: ${trainSrc}. Run "npm run dataset:vo:pack" first.`
	);
}

fs.mkdirSync(MLX_DIR, { recursive: true });
fs.copyFileSync(trainSrc, path.join(MLX_DIR, 'train.jsonl'));

if (fs.existsSync(validSrc)) {
	fs.copyFileSync(validSrc, path.join(MLX_DIR, 'valid.jsonl'));
} else {
	// Fallback: duplicate a tiny slice if valid file wasn't created (e.g. tiny smoke run)
	const firstLine = fs.readFileSync(trainSrc, 'utf8').trim().split('\n')[0] || '';
	fs.writeFileSync(path.join(MLX_DIR, 'valid.jsonl'), firstLine + '\n', 'utf8');
}

const trainCount = fs.readFileSync(path.join(MLX_DIR, 'train.jsonl'), 'utf8').trim().split('\n').filter(Boolean).length;
const validCount = fs.readFileSync(path.join(MLX_DIR, 'valid.jsonl'), 'utf8').trim().split('\n').filter(Boolean).length;

console.log(`✓ Prepared MLX data directory: ${path.relative(process.cwd(), MLX_DIR)}`);
console.log(`  • train.jsonl: ${trainCount} examples`);
console.log(`  • valid.jsonl: ${validCount} examples`);
console.log(`  Next: mlx_lm.lora --config scripts/dataset-pilot/training/mlx-lora-config.yaml`);
