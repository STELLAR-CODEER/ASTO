'use strict';

// 给 electron-builder 的 portable 模板打补丁。
//
// 原版 portable.nsi 每次启动都做两件要命的事：
//   1. RMDir /r $INSTDIR —— 把上次解压好的运行时删掉
//   2. SectionEnd 之前再删一次
// 结果 85MB 的 exe 每双击一次就要重新解压 ~250MB 到临时目录（实测 11.7 秒）。
//
// 补丁把解压目录改到 exe 旁边的 .se-runtime\<unpackDirName>\（不占 C 盘），
// 解压完写一个 .se-ready 标记，之后启动只要看到标记就直接拉起 exe。

const fs = require('fs');
const path = require('path');

const MARK = 'StartEditor:runtime-cache';

function patch() {
  const tpl = path.join(
    __dirname,
    '..',
    'node_modules',
    'app-builder-lib',
    'templates',
    'nsis',
    'portable.nsi'
  );

  if (!fs.existsSync(tpl)) {
    throw new Error('找不到 portable.nsi：' + tpl);
  }

  let src = fs.readFileSync(tpl, 'utf8');
  if (src.indexOf(MARK) !== -1) {
    console.log('[patch] 模板已打过补丁，跳过');
    return;
  }

  const before = src;

  // 1) 解压目录：%TEMP% -> <exe目录>\.se-runtime\<unpackDirName>
  src = src.replace(
    /StrCpy \$INSTDIR "\$TEMP\\\$\{UNPACK_DIR_NAME\}/,
    'StrCpy $INSTDIR "$EXEDIR\\.se-runtime\\${UNPACK_DIR_NAME}'
  );

  // 2) 解压前先看标记，有就跳过整个解压
  src = src.replace(
    /(\r?\n)([ \t]*)RMDir \/r \$INSTDIR(\r?\n)([ \t]*)SetOutPath \$INSTDIR/,
    '$1$2; ' + MARK + '$1' +
      '$2IfFileExists "$INSTDIR\\.se-ready" se_runtime_ready$1' +
      '$2RMDir /r $INSTDIR$3$4SetOutPath $INSTDIR'
  );

  // 3) 解压结束后写标记，并落地跳转点
  src = src.replace(
    /(\r?\n)([ \t]*)System::Call 'Kernel32::SetEnvironmentVariable\(t, t\)i \("PORTABLE_EXECUTABLE_DIR"/,
    '$1$2FileOpen $9 "$INSTDIR\\.se-ready" w$1' +
      '$2FileWrite $9 "ok"$1' +
      '$2FileClose $9$1' +
      '$2se_runtime_ready:$1' +
      '$2SetOutPath $INSTDIR$1$1' +
      '$2System::Call \'Kernel32::SetEnvironmentVariable(t, t)i ("PORTABLE_EXECUTABLE_DIR"'
  );

  // 4) 退出时保留解压结果（否则下次又得从头解压）
  src = src.replace(
    /([ \t]*)SetOutPath \$EXEDIR\r?\n[ \t]*RMDir \/r \$INSTDIR/,
    '$1SetOutPath $EXEDIR'
  );

  if (src === before) {
    throw new Error('替换没有生效，模板结构与预期不符');
  }

  const checks = [
    ['解压目录已改到 exe 旁边', src.indexOf('$EXEDIR\\.se-runtime') !== -1],
    ['存在 .se-ready 判断', src.indexOf('IfFileExists "$INSTDIR\\.se-ready"') !== -1],
    ['存在 se_runtime_ready 跳转点', src.indexOf('se_runtime_ready:') !== -1],
    ['退出时不再删除运行时', !/SetOutPath \$EXEDIR\r?\n[ \t]*RMDir \/r \$INSTDIR/.test(src)]
  ];

  const bad = checks.filter((c) => !c[1]);
  if (bad.length) {
    throw new Error('部分替换失败：' + bad.map((c) => c[0]).join('、'));
  }

  fs.writeFileSync(tpl, src, 'utf8');
  console.log('[patch] portable.nsi 已打补丁：' + checks.map((c) => c[0]).join(' / '));
}

module.exports = patch;

if (require.main === module) {
  try {
    patch();
  } catch (err) {
    console.error('[patch] ' + err.message);
    process.exit(1);
  }
}
