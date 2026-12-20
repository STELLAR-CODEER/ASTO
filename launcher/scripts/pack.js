'use strict';

// 便携版打包入口。
//
// 两个动作：
//   1. 先给 electron-builder 的 portable 模板打补丁（跳过重复解压）
//   2. 传入本次构建唯一的 unpackDirName —— 这样改了代码重新打包，
//      新 exe 不会复用上一版的解压缓存，旧目录由程序启动后异步清理。

const { spawnSync } = require('child_process');
const path = require('path');

require('./patch-portable-nsis')();

const projectDir = path.join(__dirname, '..');
const pkg = require(path.join(projectDir, 'package.json'));

const prefix = process.env.SE_UNPACK_PREFIX || pkg.name.replace(/^starteditor-/, '');
const stamp = new Date()
  .toISOString()
  .replace(/[-:TZ.]/g, '')
  .slice(0, 12);
const unpackName = `${prefix}-${pkg.version}-${stamp}`;

const cli = require.resolve('electron-builder/cli.js');
const args = [
  cli,
  '--win',
  'portable',
  `-c.portable.unpackDirName=${unpackName}`,
  ...process.argv.slice(2)
];

console.log('[pack] unpackDirName = ' + unpackName);
const result = spawnSync(process.execPath, args, { stdio: 'inherit', cwd: projectDir });
process.exit(result.status === null ? 1 : result.status);
