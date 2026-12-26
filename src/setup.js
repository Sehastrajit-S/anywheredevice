import { existsSync, readFileSync, writeFileSync, readdirSync } from 'fs';
import { resolve, dirname } from 'path';
import { fileURLToPath } from 'url';
import { homedir, userInfo, platform } from 'os';
import inquirer from 'inquirer';
import chalk from 'chalk';

const __dirname = dirname(fileURLToPath(import.meta.url));
const CONFIG_PATH = resolve(__dirname, '..', 'devices.yaml');

export function needsSetup() {
  return !existsSync(CONFIG_PATH);
}

function findSSHKeys() {
  const sshDir = resolve(homedir(), '.ssh');
  if (!existsSync(sshDir)) return [];
  try {
    return readdirSync(sshDir)
      .filter(f => !f.endsWith('.pub') && !f.includes('known_hosts') && !f.includes('config') && !f.includes('authorized') && !f.includes('allowed'))
      .filter(f => {
        try {
          const content = readFileSync(resolve(sshDir, f), 'utf8');
          return content.includes('PRIVATE KEY');
        } catch { return false; }
      })
      .map(f => resolve(sshDir, f));
  } catch { return []; }
}

export async function runSetup() {
  console.clear();
  console.log(chalk.cyan(`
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
    ╚═════╝ ╚══════╝  ╚═══╝  ╚═╝ ╚═════╝╚══════╝
  `));

  console.log(chalk.cyan('    First-time setup\n'));
  console.log(chalk.dim('    AnywhereDevice discovers your Tailscale devices automatically.'));
  console.log(chalk.dim('    Just set your default SSH credentials below.\n'));

  const currentUser = userInfo().username;
  const keys = findSSHKeys();

  const keyChoices = keys.map(k => ({
    name: k.replace(homedir(), '~'),
    value: k,
  }));
  if (keyChoices.length === 0) {
    keyChoices.push({ name: '~/.ssh/id_ed25519 (default)', value: resolve(homedir(), '.ssh', 'id_ed25519') });
  }
  keyChoices.push({ name: 'Enter path manually', value: '__custom__' });

  const answers = await inquirer.prompt([
    {
      type: 'input',
      name: 'username',
      message: 'Default SSH username for Tailscale devices:',
      default: currentUser,
    },
    {
      type: 'list',
      name: 'keyPath',
      message: 'SSH private key:',
      choices: keyChoices,
    },
    {
      type: 'input',
      name: 'customKey',
      message: 'Path to SSH private key:',
      when: (a) => a.keyPath === '__custom__',
      validate: (v) => existsSync(v.replace(/^~/, homedir())) || 'File not found',
    },
  ]);

  const keyPath = answers.customKey || answers.keyPath;
  const keyDisplay = keyPath.replace(homedir(), '~');

  let yaml = `# AnywhereDevice Configuration
# Tailscale devices are auto-discovered. Add manual overrides below.

defaults:
  username: ${answers.username}
  privateKey: ${keyDisplay}

# Manual devices or overrides (name matching a Tailscale device overrides it)
# Example:
#   - name: my-server
#     host: 192.168.1.100
#     port: 22
#     username: admin
#     auth: key
#     privateKey: ~/.ssh/id_ed25519
#     defaultDir: /home/admin
#     os: linux
devices: []
`;

  const { addManual } = await inquirer.prompt([{
    type: 'confirm',
    name: 'addManual',
    message: 'Add a manual device now? (you can edit devices.yaml later)',
    default: false,
  }]);

  const manualDevices = [];

  if (addManual) {
    let adding = true;
    while (adding) {
      const dev = await inquirer.prompt([
        { type: 'input', name: 'name', message: 'Device name:' },
        { type: 'input', name: 'host', message: 'Host (IP or hostname):' },
        { type: 'input', name: 'username', message: 'SSH username:', default: answers.username },
        { type: 'list', name: 'os', message: 'OS:', choices: ['linux', 'windows', 'macos'], default: 'linux' },
        { type: 'input', name: 'defaultDir', message: 'Default directory (optional):', default: '' },
        { type: 'confirm', name: 'more', message: 'Add another device?', default: false },
      ]);
      manualDevices.push(dev);
      adding = dev.more;
    }
  }

  if (manualDevices.length > 0) {
    yaml = `# AnywhereDevice Configuration
# Tailscale devices are auto-discovered. Add manual overrides below.

defaults:
  username: ${answers.username}
  privateKey: ${keyDisplay}

devices:
`;
    for (const d of manualDevices) {
      yaml += `  - name: ${d.name}
    host: ${d.host}
    port: 22
    username: ${d.username}
    auth: key
    privateKey: ${keyDisplay}
    ${d.defaultDir ? `defaultDir: ${d.defaultDir}` : `defaultDir: ${d.os === 'windows' ? `C:/Users/${d.username}` : `/home/${d.username}`}`}
    os: ${d.os}

`;
    }
  }

  writeFileSync(CONFIG_PATH, yaml);

  console.log('');
  console.log(chalk.green('    ✓ Configuration saved to devices.yaml'));
  console.log(chalk.dim(`    Edit ${CONFIG_PATH} to add more devices.\n`));

  await new Promise(r => setTimeout(r, 1500));
}
