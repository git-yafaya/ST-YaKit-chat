// 成片：真实截屏播放器在底层，片头、片尾盖在上面，字幕和配乐在最上层。
import { AbsoluteFill, Audio, staticFile, useCurrentFrame } from 'remotion';
import { VIDEO } from './timeline.js';
import { span } from './lib/motion.js';
import { PAPER } from './theme.js';
import { Finale, Opening } from './ui/cards.jsx';
import { Caption } from './ui/overlay.jsx';
import { Player } from './ui/player.jsx';

export function Video() {
  const f = useCurrentFrame();
  return (
    <AbsoluteFill style={{ background: PAPER, overflow: 'hidden' }}>
      <Audio src={staticFile('music.wav')} />
      <Player f={f} />
      <Opening f={f} />
      <Finale f={f} />
      {VIDEO.shots.map(shot => shot.caption && <Caption key={shot.id} name={shot.caption[0]} text={shot.caption[1]} visible={span(f, shot.from, shot.to)} />)}
    </AbsoluteFill>
  );
}
