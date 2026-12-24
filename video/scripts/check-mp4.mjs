// 检查 mp4 的顶层结构：moov 要在 mdat 前面（faststart），网页里才能边下边播。用法：node scripts/check-mp4.mjs out/video.mp4
import { closeSync, fstatSync, openSync, readSync } from 'node:fs';

const path = process.argv[2];
if (!path) {
  console.error('用法：node scripts/check-mp4.mjs <文件.mp4>');
  process.exit(2);
}
const fd = openSync(path, 'r');
const size = fstatSync(fd).size;
const head = Buffer.alloc(16);
const order = [];
for (let pos = 0; pos + 8 <= size; ) {
  readSync(fd, head, 0, 16, pos);
  const type = head.toString('latin1', 4, 8);
  let boxSize = head.readUInt32BE(0);
  if (boxSize === 1) boxSize = Number(head.readBigUInt64BE(8));
  else if (boxSize === 0) boxSize = size - pos;
  if (boxSize < 8) {
    console.error(`第 ${pos} 字节处的 ${type} 大小异常，文件可能不完整`);
    process.exit(1);
  }
  order.push(type);
  pos += boxSize;
}
closeSync(fd);
console.log(`顶层：${order.join(' → ')}，${(size / 1024 / 1024).toFixed(1)} MB`);
const moov = order.indexOf('moov');
const mdat = order.indexOf('mdat');
if (moov < 0 || mdat < 0) {
  console.error('缺少 moov 或 mdat，文件可能不完整');
  process.exit(1);
}
if (moov > mdat) {
  console.error('moov 在 mdat 后面，重新封装：ffmpeg -i in.mp4 -c copy -movflags +faststart out.mp4');
  process.exit(1);
}
console.log('moov 在前，可以边下边播');
