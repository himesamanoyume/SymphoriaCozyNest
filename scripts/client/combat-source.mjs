// 已核验批次唯一入口。新增批次应先核对导出报告、各页 SHA256 和双端版本，再变更此处。
// 原始完整导出可使用同结构的独立清单 {files:{文件名:{sha256}}}，无须套用旧版修复脚本。
export const combatSource={
  game:'1.0.0.30',version:'4.2.1',cn:'35614636',directory:'tmp/client-export-4.2.1-recovered',
  manifest:'recovery.json',digest:'809233eeefff567656786e9e7e2a34808c33aace81262867bb1858b316337de8',
  precisionRows:3026641,slots:119633,baseOnly:['500544'],
};
