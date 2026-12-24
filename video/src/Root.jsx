// 合成列表：一支视频一项，尺寸、帧率和片长都从时间表取。
import { Composition } from 'remotion';
import { Video } from './Video.jsx';
import { FPS, H, VIDEO, W, frameOf } from './timeline.js';

export const Root = () => <Composition id="Video" component={Video} durationInFrames={frameOf(VIDEO.beats)} fps={FPS} width={W} height={H} />;
