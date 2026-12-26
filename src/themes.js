import chalk from 'chalk';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const PREFS_PATH = resolve(__dirname, '..', '.prefs.json');

export const THEMES = {
  cyber: {
    name: 'Cyber',
    primary: chalk.cyan,
    secondary: chalk.gray,
    accent: chalk.green,
    highlight: chalk.cyanBright.bold,
    dim: chalk.dim,
    error: chalk.red,
    warn: chalk.yellow,
    logo: chalk.cyan,
    selector: chalk.cyan.bold,
  },
  hacker: {
    name: 'Hacker',
    primary: chalk.green,
    secondary: chalk.gray,
    accent: chalk.greenBright,
    highlight: chalk.greenBright.bold,
    dim: chalk.dim,
    error: chalk.red,
    warn: chalk.yellow,
    logo: chalk.green,
    selector: chalk.green.bold,
  },
  sunset: {
    name: 'Sunset',
    primary: chalk.hex('#ff6b6b'),
    secondary: chalk.gray,
    accent: chalk.hex('#ffa502'),
    highlight: chalk.hex('#ff6b6b').bold,
    dim: chalk.dim,
    error: chalk.red,
    warn: chalk.yellow,
    logo: chalk.hex('#ff6b6b'),
    selector: chalk.hex('#ffa502').bold,
  },
  purple: {
    name: 'Purple Rain',
    primary: chalk.hex('#a78bfa'),
    secondary: chalk.gray,
    accent: chalk.hex('#c084fc'),
    highlight: chalk.hex('#a78bfa').bold,
    dim: chalk.dim,
    error: chalk.red,
    warn: chalk.yellow,
    logo: chalk.hex('#a78bfa'),
    selector: chalk.hex('#c084fc').bold,
  },
  mono: {
    name: 'Mono',
    primary: chalk.white,
    secondary: chalk.gray,
    accent: chalk.whiteBright,
    highlight: chalk.whiteBright.bold,
    dim: chalk.dim,
    error: chalk.red,
    warn: chalk.yellow,
    logo: chalk.white,
    selector: chalk.whiteBright.bold,
  },
  ocean: {
    name: 'Ocean',
    primary: chalk.hex('#0ea5e9'),
    secondary: chalk.gray,
    accent: chalk.hex('#38bdf8'),
    highlight: chalk.hex('#0ea5e9').bold,
    dim: chalk.dim,
    error: chalk.red,
    warn: chalk.yellow,
    logo: chalk.hex('#0ea5e9'),
    selector: chalk.hex('#38bdf8').bold,
  },
};

export function loadTheme() {
  try {
    if (existsSync(PREFS_PATH)) {
      const prefs = JSON.parse(readFileSync(PREFS_PATH, 'utf8'));
      if (prefs.theme && THEMES[prefs.theme]) return prefs.theme;
    }
  } catch {}
  return 'cyber';
}

export function saveTheme(name) {
  let prefs = {};
  try {
    if (existsSync(PREFS_PATH)) prefs = JSON.parse(readFileSync(PREFS_PATH, 'utf8'));
  } catch {}
  prefs.theme = name;
  writeFileSync(PREFS_PATH, JSON.stringify(prefs, null, 2));
}

export function getTheme() {
  return THEMES[loadTheme()];
}
