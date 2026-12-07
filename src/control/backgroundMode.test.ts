import test from 'node:test';
import assert from 'node:assert/strict';
import {
  activateBackgroundMode,
  detectBackgroundCapabilities,
  formatBackgroundFailureMessage,
} from './backgroundMode';

test('detectBackgroundCapabilities identifies documentPiP, videoPiP, iframe, mobile, and native bridge cleanly', () => {
  const caps = detectBackgroundCapabilities({
    win: {
      AndroidGestoCam: { setBackgroundMode: () => true },
      documentPictureInPicture: { requestWindow: async () => ({} as Window) },
      self: { id: 1 },
      top: { id: 2 },
      matchMedia: () => ({ matches: true }),
    },
    doc: { pictureInPictureEnabled: true },
    nav: { userAgent: 'Mozilla/5.0 (Linux; Android 14)' },
    videoEl: { requestPictureInPicture: async () => ({}) },
  });

  assert.deepEqual(caps, {
    hasNativeBridge: true,
    supportsDocumentPip: true,
    supportsVideoPip: true,
    isEmbeddedIframe: true,
    isTouchMobileDevice: true,
  });
});

test('formatBackgroundFailureMessage explains mobile, iframe, desktop unsupported, and blocked states clearly', () => {
  const mobileMsg = formatBackgroundFailureMessage('pip_unsupported', {
    hasNativeBridge: false,
    supportsDocumentPip: false,
    supportsVideoPip: false,
    isEmbeddedIframe: false,
    isTouchMobileDevice: true,
  });
  assert.match(mobileMsg, /móvil/i);
  assert.match(mobileMsg, /Accesibilidad/i);

  const iframeMsg = formatBackgroundFailureMessage('pip_blocked', {
    hasNativeBridge: false,
    supportsDocumentPip: false,
    supportsVideoPip: false,
    isEmbeddedIframe: true,
    isTouchMobileDevice: false,
  });
  assert.match(iframeMsg, /incrustado|pestaña/i);

  const deniedMsg = formatBackgroundFailureMessage(
    'camera_denied',
    {
      hasNativeBridge: false,
      supportsDocumentPip: true,
      supportsVideoPip: true,
      isEmbeddedIframe: false,
      isTouchMobileDevice: false,
    },
    'Permiso de cámara requerido o revocado',
  );
  assert.equal(deniedMsg, 'Permiso de cámara requerido o revocado');
});

test('activateBackgroundMode uses native Android bridge when present and rolls back if camera fails', async () => {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const bridgeStates: boolean[] = [];

  g.window = {
    AndroidGestoCam: {
      setBackgroundMode: (enable: boolean) => {
        bridgeStates.push(enable);
        return true;
      },
    },
  };

  try {
    const failed = await activateBackgroundMode({
      ensureCameraReady: async () => ({
        active: false,
        cameraError: 'Permiso denegado',
        denied: true,
      }),
      getPrimaryVideo: () => null,
      onToggleSoftPause: () => {},
      onStopDetector: () => {},
      onExternalClose: () => {},
    });
    assert.equal(failed.ok, false);
    if (!failed.ok) {
      assert.equal(failed.reason, 'camera_denied');
    }
    assert.deepEqual(bridgeStates, [true, false]);

    bridgeStates.length = 0;
    const succeeded = await activateBackgroundMode({
      ensureCameraReady: async () => ({ active: true, cameraError: null, denied: false }),
      getPrimaryVideo: () => null,
      onToggleSoftPause: () => {},
      onStopDetector: () => {},
      onExternalClose: () => {},
    });
    assert.equal(succeeded.ok, true);
    if (succeeded.ok) {
      assert.equal(succeeded.session.kind, 'native_bridge');
      await succeeded.session.close();
      assert.deepEqual(bridgeStates, [true, false]);
    }
  } finally {
    g.window = prevWindow;
  }
});

test('activateBackgroundMode fails honestly when PiP is unsupported instead of faking active state', async () => {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;

  g.window = {
    self: {},
    top: undefined,
  };
  g.document = {
    pictureInPictureEnabled: false,
  };

  try {
    const res = await activateBackgroundMode({
      ensureCameraReady: async () => ({ active: true, cameraError: null, denied: false }),
      getPrimaryVideo: () => null,
      onToggleSoftPause: () => {},
      onStopDetector: () => {},
      onExternalClose: () => {},
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.reason, 'pip_unsupported');
      assert.ok(res.message.length > 20);
    }
  } finally {
    g.window = prevWindow;
    g.document = prevDocument;
  }
});

test('activateBackgroundMode reports pip_blocked when Document PiP throws NotAllowedError and no video fallback works', async () => {
  const g = globalThis as Record<string, unknown>;
  const prevWindow = g.window;
  const prevDocument = g.document;

  g.window = {
    self: {},
    top: {},
    documentPictureInPicture: {
      requestWindow: async () => {
        throw new DOMException('Blocked', 'NotAllowedError');
      },
    },
  };
  g.document = {
    pictureInPictureEnabled: false,
  };

  try {
    const res = await activateBackgroundMode({
      ensureCameraReady: async () => ({ active: true, cameraError: null, denied: false }),
      getPrimaryVideo: () => null,
      onToggleSoftPause: () => {},
      onStopDetector: () => {},
      onExternalClose: () => {},
    });
    assert.equal(res.ok, false);
    if (!res.ok) {
      assert.equal(res.reason, 'pip_blocked');
    }
  } finally {
    g.window = prevWindow;
    g.document = prevDocument;
  }
});
