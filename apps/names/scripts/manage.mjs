// The owner's commands for the usernames server. They run through the Cloudflare login on this computer; the server
// itself has no admin page and no admin key.
//   node scripts/manage.mjs remove <name>   takes a name down for good
//   node scripts/manage.mjs close           stops new names; existing ones keep working
//   node scripts/manage.mjs open            takes new names again
//   node scripts/manage.mjs status          how many names there are, and whether sign-ups are open
// Add --local for the database of the server on this computer. The public list follows within five minutes.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const local = args.includes('--local');
const [command, name] = args.filter((a) => a !== '--local');

const COMMANDS = {
  remove: () => {
    // The only text that reaches the SQL, so it can be nothing but a name.
    if (!/^[a-z][a-z0-9.]{2,19}$/.test(name ?? ''))
      throw new Error('Which name? For example: remove linh.tran');
    return `DELETE FROM records WHERE name = '${name}'; UPDATE names SET status = 'blocked' WHERE name = '${name}' RETURNING name, status;`;
  },
  close: () => 'INSERT OR IGNORE INTO closed (id) VALUES (1);',
  open: () => 'DELETE FROM closed;',
  status: () =>
    "SELECT (SELECT COUNT(*) FROM names WHERE status = 'active') AS active, (SELECT COUNT(*) FROM names WHERE status <> 'active') AS blocked, (SELECT COUNT(*) FROM closed) = 0 AS open;",
};

try {
  const sql = COMMANDS[command]?.();
  if (!sql)
    throw new Error('Use: remove <name> | close | open | status, with --local for this computer');
  const where = local
    ? ['moor-names-local', '--local', '--env', 'local']
    : ['moor-names', '--remote'];
  const { status } = spawnSync(
    'npx',
    ['wrangler@4', 'd1', 'execute', where[0], ...where.slice(1), '--command', `"${sql}"`],
    { cwd: fileURLToPath(new URL('..', import.meta.url)), stdio: 'inherit', shell: true },
  );
  process.exitCode = status ?? 1;
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
}
