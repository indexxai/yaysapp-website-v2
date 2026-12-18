# Web call buttons: camera, microphone, screen share

The buttons on the web call screen must always match what the camera, microphone and screen share are really doing,
however fast they are clicked.

- **Automated test:** `apps/web/e2e/call-buttons.spec.ts` (the test names start with the numbers below). It runs in CI
  with the rest of the web tests.
- **Code under test:** `CallSession` in `apps/web/components/call-media.tsx`.

## Test cases

Each one starts with Ali calling Sara on the web and Sara accepting. Ali's camera and screen share take 0.8 seconds to
start, like real ones. "Double click" means two clicks with nothing in between.

| No. | Steps (Ali) | Expected | Before the fix | After the fix |
| --- | --- | --- | --- | --- |
| WCB-01 | Turn the camera on, off and on again, waiting each time | Sara sees the video, then the photo, then the video | Pass | Pass |
| WCB-02 | Double click "Turn on video", then click "Camera off" once | Camera comes on and the button says "Camera off"; one click turns it off | Fail | Pass |
| WCB-03 | Camera on, double click "Camera off", then click once to turn it on | Camera goes off, then one click brings it back | Fail | Pass |
| WCB-04 | Block the camera and click "Turn on video"; allow it and click again | A message says why and the camera stays off; then one click turns it on and the message goes | Pass | Pass |
| WCB-05 | In a video call, double click "Camera off" | Camera is off and the button says "Camera on" | Fail | Pass |
| WCB-06 | Double click "Mute", then click "Unmute" | Sara sees "Ali is muted" and the button says "Unmute"; one click unmutes | Fail | Pass |
| WCB-07 | Double click "Share screen", then click "Stop sharing" | The browser asks once and shares once; one click stops it | Fail | Pass |
| WCB-08 | Share the screen, then stop it from the browser's own bar | Sharing ends and the button goes back to "Share screen" | Fail | Pass |

Run on 18 December 2026: 2 of 8 passed before the fix, 8 of 8 after it.

## Run them again

MongoDB, Redis and LiveKit 1.12 or newer must be installed (`mongod`, `redis-server`, `livekit-server`).

    cd apps/web
    NEXT_PUBLIC_API_URL=http://127.0.0.1:4100 NEXT_PUBLIC_DEV_GOOGLE=1 npx next build
    pnpm --filter @yays/api build
    npx playwright test call-buttons

The tests start their own local API, which reads `apps/api/.env` if that file exists. Make sure it holds no live
settings first, or run from a fresh clone.

## Check by hand on real devices

The automated tests use the browser's pretend camera, and the iPhone simulator has no camera. Before a release, also
check on real devices:

1. Web to iPhone: camera on, off and on again on each side.
2. iPhone locked: a call rings on the lock screen and connects when answered.
3. Sound is heard both ways for at least 30 seconds.
