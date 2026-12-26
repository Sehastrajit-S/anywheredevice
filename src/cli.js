#!/usr/bin/env node

import chalk from 'chalk';
import inquirer from 'inquirer';
import { loadDevices } from './config.js';
import { createConnection, execCommand } from './ssh.js';
import { getTheme, THEMES, saveTheme, loadTheme } from './themes.js';
import { needsSetup, runSetup } from './setup.js';

const VERSION = '2.0.0';

const LOGO = `
     █████╗ ███╗   ██╗██╗   ██╗██╗    ██╗██╗  ██╗███████╗██████╗ ███████╗
    ██╔══██╗████╗  ██║╚██╗ ██╔╝██║    ██║██║  ██║██╔════╝██╔══██╗██╔════╝
    ███████║██╔██╗ ██║ ╚████╔╝ ██║ █╗ ██║███████║█████╗  ██████╔╝█████╗
    ██╔══██║██║╚██╗██║  ╚██╔╝  ██║███╗██║██╔══██║██╔══╝  ██╔══██╗██╔══╝
    ██║  ██║██║ ╚████║   ██║   ╚███╔███╔╝██║  ██║███████╗██║  ██║███████╗
    ╚═╝  ╚═╝╚═╝  ╚═══╝   ╚═╝    ╚══╝╚══╝ ╚═╝  ╚═╝╚══════╝╚═╝  ╚═╝╚══════╝
    ██████╗ ███████╗██╗   ██╗██╗ ██████╗███████╗
    ██╔══██╗██╔════╝██║   ██║██║██╔════╝██╔════╝
    ██║  ██║█████╗  ██║   ██║██║██║     █████╗
    ██║  ██║██╔══╝  ╚██╗ ██╔╝██║██║     ██╔══╝
    ██████╔╝███████╗ ╚████╔╝ ██║╚██████╗███████╗
    ╚═════╝ ╚══════╝  ╚═══╝  ╚═╝ ╚═════╝╚══════╝`;

function renderHome(t, devices) {
  console.clear();

  console.log(t.logo(LOGO));
  console.log('');
  console.log(`    ${t.primary('Code on any device, from anywhere')}       ${t.dim(`v${VERSION}`)}`);
  console.log('');
  console.log(t.dim('    ─'.repeat(12)));
  console.log('');
  console.log(`    ${t.highlight('Devices')}                   ${t.secondary(`${devices.length} online`)}`);
  console.log('');
}

function deviceChoices(devices, t) {
  return devices.map((d, i) => {
    const tag = d.isSelf ? t.accent('[LOCAL]') : d.source === 'tailscale' ? t.primary('[TS]') : t.secondary('[MANUAL]');
    const os = t.dim(`${d.os}`);
    const host = t.secondary(`${d.username}@${d.host}`);
    return {
      name: `  ${tag} ${chalk.white.bold(d.name)}  ${host}  ${os}`,
      value: d,
      short: d.name,
    };
  });
}

async function selectTheme(t) {
  console.clear();
  console.log(t.logo(LOGO));
  console.log('');
  console.log(`    ${t.highlight('Themes')}`);
  console.log('');

  const current = loadTheme();
  const choices = Object.entries(THEMES).map(([key, theme]) => ({
    name: `  ${theme.logo('█▓░')} ${theme.primary(theme.name)}${key === current ? t.accent(' ◄ current') : ''}`,
    value: key,
    short: theme.name,
  }));

  choices.push(new inquirer.Separator(''));
  choices.push({ name: t.secondary('  ← Back'), value: '__back__', short: 'Back' });

  const { theme } = await inquirer.prompt([{
    type: 'list',
    name: 'theme',
    message: t.dim('Select theme:'),
    choices,
    pageSize: 15,
    prefix: t.selector('>'),
  }]);

  if (theme === '__back__') return;

  saveTheme(theme);
  const newT = THEMES[theme];
  console.log('');
  console.log(`    ${newT.accent('✓')} Theme set to ${newT.primary(newT.name)}`);
  await sleep(800);
}

async function connectDevice(device, t) {
  process.stdout.write(`\n    ${t.dim('Connecting to')} ${t.primary(device.name)}${t.dim('...')}`);

  let conn;
  try {
    conn = await createConnection(device);
  } catch (err) {
    console.log(`\n    ${t.error('✗')} ${t.error(err.message)}`);
    await sleep(1500);
    return;
  }

  process.stdout.write(` ${t.accent('✓')}\n`);

  process.stdout.write(`    ${t.dim('Checking Claude Code...')}`);
  let claudePath = null;
  try {
    const { stdout } = await execCommand(conn,
      'which claude 2>/dev/null || command -v claude 2>/dev/null || ' +
      'test -f "$HOME/.local/bin/claude" && echo "$HOME/.local/bin/claude" || echo ""'
    );
    claudePath = stdout.split('\n')[0] || null;
    if (claudePath) {
      process.stdout.write(` ${t.accent('✓')} ${t.dim(claudePath)}\n`);
    } else {
      process.stdout.write(` ${t.warn('not found')}\n`);
    }
  } catch {
    process.stdout.write(` ${t.warn('skip')}\n`);
  }

  console.log('');
  console.log(t.dim('    ─'.repeat(12)));
  console.log('');
  console.log(`    ${t.secondary('Device:')}   ${t.primary(device.name)}`);
  console.log(`    ${t.secondary('Host:')}     ${t.dim(`${device.username}@${device.host}`)}`);
  if (claudePath) console.log(`    ${t.secondary('Claude:')}   ${t.dim(claudePath)}`);
  console.log('');
  console.log(t.dim('    ─'.repeat(12)));
  console.log(`    ${t.dim('Dropping into shell. Type')} ${t.accent('claude')} ${t.dim('to start Claude Code.')}`);
  console.log(`    ${t.dim('Type')} ${t.accent('exit')} ${t.dim('to return.')}`);
  console.log('');

  await new Promise((resolve, reject) => {
    conn.shell({
      rows: process.stdout.rows || 24,
      cols: process.stdout.columns || 80,
      term: process.env.TERM || 'xterm-256color',
    }, (err, stream) => {
      if (err) {
        console.log(`    ${t.error('✗')} ${t.error(err.message)}`);
        conn.end();
        return resolve();
      }

      stream.pipe(process.stdout);

      process.stdin.setRawMode(true);
      process.stdin.resume();
      process.stdin.pipe(stream);
      stream.stderr.pipe(process.stderr);

      const onResize = () => {
        stream.setWindow(process.stdout.rows || 24, process.stdout.columns || 80, 0, 0);
      };
      process.stdout.on('resize', onResize);

      stream.on('close', () => {
        process.stdin.setRawMode(false);
        process.stdin.unpipe(stream);
        process.stdin.pause();
        process.stdout.removeListener('resize', onResize);
        conn.end();
        resolve();
      });
    });
  });
}

function sleep(ms) {
  return new Promise(r => setTimeout(r, ms));
}

async function main() {
  if (needsSetup()) {
    await runSetup();
  }

  while (true) {
    const t = getTheme();

    let devices;
    try {
      devices = loadDevices();
    } catch (err) {
      console.error(t.error(`\n    ${err.message}`));
      process.exit(1);
    }

    renderHome(t, devices);

    const choices = [
      ...deviceChoices(devices, t),
      new inquirer.Separator(''),
      { name: `  ${t.secondary('/themes')}  ${t.dim('Change color theme')}`, value: '__themes__', short: 'Themes' },
      { name: `  ${t.secondary('/quit')}    ${t.dim('Exit')}`, value: '__quit__', short: 'Quit' },
    ];

    const { action } = await inquirer.prompt([{
      type: 'list',
      name: 'action',
      message: t.dim('Select:'),
      choices,
      pageSize: 20,
      prefix: t.selector('>'),
    }]);

    if (action === '__quit__') {
      console.log(`\n    ${t.dim('Goodbye.')}\n`);
      process.exit(0);
    }

    if (action === '__themes__') {
      await selectTheme(t);
      continue;
    }

    await connectDevice(action, t);
  }
}

main().catch(err => {
  console.error(chalk.red(`Fatal: ${err.message}`));
  process.exit(1);
});
