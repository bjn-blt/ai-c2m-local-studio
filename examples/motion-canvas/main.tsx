import {makeScene2D, Circle, Txt} from '@motion-canvas/2d';
import {all, createRef, easeInOutCubic, waitFor} from '@motion-canvas/core';

export const settings = {width: 960, height: 540, fps: 30};

export default makeScene2D(function* (view) {
  view.fill('#080808');
  const circle = createRef<Circle>();
  view.add(<Circle ref={circle} x={-280} size={100} stroke={'#ffffff'} lineWidth={3} />);
  view.add(<Txt text={'MOTION / CANVAS'} y={145} fill={'#ffffff'} fontSize={28} fontFamily={'sans-serif'} letterSpacing={6} />);
  yield* all(
    circle().position.x(280, 1.5, easeInOutCubic).to(-280, 1.5, easeInOutCubic),
    circle().scale(1.5, 1.5).to(1, 1.5),
  );
  yield* waitFor(0.5);
});
