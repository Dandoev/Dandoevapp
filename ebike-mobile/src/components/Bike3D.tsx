import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Image, PanResponder, Platform, View, type ImageSourcePropType } from 'react-native';
import { WebView } from 'react-native-webview';
import { BikeImage } from './ui';
import { BIKE_3D_PAGE } from '../lib/bike3dPage';
import type { Bike } from '../lib/types';

/** The bikes we have a 3D model of, with the picture shown until the 3D one is ready. Same models as the riders app. */
const STILLS: Record<string, ImageSourcePropType> = {
  g90: require('../../assets/bike3d/g90.webp'),
  x2: require('../../assets/bike3d/x2.webp'),
  x4: require('../../assets/bike3d/x4.webp'),
  x5: require('../../assets/bike3d/x5.webp'),
  x5lite: require('../../assets/bike3d/x5lite.webp'),
  x6: require('../../assets/bike3d/x6.webp'),
};

/** From the catalogue name: "DandoEv X5 LITE" is x5lite. The G90 Lite looks the same as the G90. */
function modelOf(name: string): string | null {
  const key = name.toLowerCase().replace(/dandoev|[^a-z0-9]/g, '');
  const model = key === 'g90lite' ? 'g90' : key;
  return Object.prototype.hasOwnProperty.call(STILLS, model) ? model : null;
}

const PAGE = { html: BIKE_3D_PAGE };

/**
 * The bike turning slowly in 3D; dragging sideways turns it by hand. A bike with no 3D model shows its photo.
 * near: on or close to the screen, so worth drawing. playing: false holds it still.
 */
export function TurningBike({ bike, height, near, playing }: { bike: Bike; height: number; near: boolean; playing: boolean }) {
  const model = modelOf(bike.name);
  if (!model) return <BikeImage uri={bike.images?.[0]} height={height} />;
  // The picture has room around the bike; cut most of it off (as BikeShowcase does in the riders app).
  const full = height * 1.42;
  return (
    <View style={{ height, backgroundColor: '#ECEAE5', overflow: 'hidden' }} accessible accessibilityRole="image" accessibilityLabel={bike.name}>
      <View style={{ position: 'absolute', left: 0, right: 0, top: (height - full) * 0.35, height: full }}>
        {near && Platform.OS !== 'web' ? <Live key={model} model={model} playing={playing} /> : <Still model={model} />}
      </View>
    </View>
  );
}

/** Square and taken by the same camera, so at full height it sits exactly where the 3D bike will be. */
function Still({ model }: { model: string }) {
  return (
    <View style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center' }}>
      <Image source={STILLS[model]} fadeDuration={0} style={{ height: '100%', width: undefined, aspectRatio: 1 }} />
    </View>
  );
}

function Live({ model, playing }: { model: string; playing: boolean }) {
  const web = useRef<WebView>(null);
  const loaded = useRef(false);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [front, setFront] = useState(AppState.currentState !== 'background');
  const paused = !playing || !front;

  const run = (js: string) => { if (loaded.current) web.current?.injectJavaScript(`${js};true;`); };

  useEffect(() => {
    const sub = AppState.addEventListener('change', s => setFront(s !== 'background'));
    return () => sub.remove();
  }, []);
  useEffect(() => { run(`viewer.pause(${paused})`); }, [paused]);

  const start = async () => {
    const reduced = await AccessibilityInfo.isReduceMotionEnabled().catch(() => false);
    if (loaded.current) return;
    loaded.current = true;
    run(`viewer.start(${JSON.stringify({ model, reduced })})`);
    run(`viewer.pause(${pausedNow.current})`);
  };
  const pausedNow = useRef(paused);
  pausedNow.current = paused;

  // Sideways only, so the shop still scrolls and a tap still opens the bike.
  const pan = useMemo(() => {
    let x = 0;
    const end = (v: number) => run(`viewer.release(${Math.round(v * 1000)})`);
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, g) => Math.abs(g.dx) > 8 && Math.abs(g.dx) > Math.abs(g.dy) * 1.5,
      onPanResponderGrant: () => { x = 0; run('viewer.hold()'); },
      onPanResponderMove: (_, g) => { run(`viewer.drag(${(g.dx - x).toFixed(2)})`); x = g.dx; },
      onPanResponderRelease: (_, g) => end(g.vx),
      onPanResponderTerminate: () => end(0),
      onPanResponderTerminationRequest: () => false,
    });
  }, []);

  if (state === 'failed') return <Still model={model} />;
  return (
    <View style={{ flex: 1 }} {...pan.panHandlers}>
      {state === 'loading' ? <Still model={model} /> : null}
      <View pointerEvents="none" style={{ flex: 1 }}>
        <WebView
          ref={web}
          source={PAGE}
          originWhitelist={['*']}
          style={{ flex: 1, backgroundColor: 'transparent' }}
          scrollEnabled={false}
          onLoadEnd={start}
          onMessage={e => setState(e.nativeEvent.data === 'ready' ? 'ready' : 'failed')}
          // The phone ran short of memory: the picture stays instead.
          onContentProcessDidTerminate={() => setState('failed')}
          onRenderProcessGone={() => setState('failed')}
        />
      </View>
    </View>
  );
}
