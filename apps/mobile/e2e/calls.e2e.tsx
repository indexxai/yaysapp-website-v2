/// <reference types="node" />
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import * as Keychain from 'react-native-keychain';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceEventEmitter, NativeModules, Platform, StyleSheet, Vibration } from 'react-native';
import App from '../App';
import { resetApiForTests } from '../src/lib/api';
import { API } from './helpers';
import { call, say, user, type U } from './people';

// No WebRTC under Jest: livekit-client is the stand-in from jest.setup.js, the call API and LiveKit server are real.
const lk = jest.requireMock('livekit-client') as { __rooms: Array<{ url?: string; token?: string; disconnected?: boolean; localParticipant: { isMicrophoneEnabled: boolean; isCameraEnabled: boolean; pubs: Record<string, { track: { facingMode?: string } } | undefined> }; __join: (id: string, o?: { video?: boolean }) => void; remoteParticipants: Map<string, unknown>; emit: (ev: string, ...a: unknown[]) => void }> };
const audio = jest.requireMock('@livekit/react-native') as { __outputs: { selected: string[] } };
const lastRoom = () => lk.__rooms[lk.__rooms.length - 1]!;
const store = (Keychain as unknown as { __store: Map<string, string> }).__store;
function launchAs(u: U) {
  store.set('yays.tokens', JSON.stringify(u.tokens));
  (globalThis as { YAYS_API_URL?: string }).YAYS_API_URL = API;
  resetApiForTests();
  return render(<App />);
}
const direct = async (a: U, b: U, text = `Hi from ${b.name}`) => { const id = (await call('/v1/conversations/direct', { userId: b.id }, a.tokens.accessToken)).id as string; await say(b, id, text); return id; };
type View = { id: string; status: string; outcome: string | null; participants: Array<{ userId: string; state: string }> };
const live = async (u: U) => (await call('/v1/calls/live', undefined, u.tokens.accessToken)) as View[];
const getCall = async (u: U, id: string) => (await call(`/v1/calls/${id}`, undefined, u.tokens.accessToken)) as View;
const status = () => screen.getAllByTestId('call-status').map((n) => (n.props.children as string))[0] ?? '';

beforeEach(async () => { store.clear(); await AsyncStorage.clear(); audio.__outputs.selected.length = 0; });
afterEach(() => jest.restoreAllMocks());

describe('Calls on mobile, against the real API and LiveKit', () => {
  it('a voice call from the chat: it rings them, they answer, the timer runs; mute, speaker, end; the call shows in the chat', async () => {
    const ali = await user('Ali'), sara = await user('Sara');
    await direct(ali, sara);
    launchAs(ali);
    fireEvent.press(await screen.findByLabelText(/^Chat with Sara/));
    fireEvent.press(await screen.findByLabelText('Voice call'));
    expect(await screen.findByTestId('call-screen')).toBeTruthy();
    // Sara's phone is being rung by the server; the room is the server's LiveKit room.
    let rung: View | undefined;
    await waitFor(async () => { rung = (await live(sara))[0]; expect(rung?.participants.find((p) => p.userId === sara.id)?.state).toBe('ringing'); });
    await waitFor(() => expect(status()).toBe('Ringing…'));
    expect(lastRoom().url).toMatch(/^ws:\/\/127\.0\.0\.1:/);
    expect(lastRoom().token?.length).toBeGreaterThan(20);
    expect(lastRoom().localParticipant.isMicrophoneEnabled).toBe(true);
    // A voice call starts on the earpiece.
    await waitFor(() => expect(audio.__outputs.selected.at(-1)).toBe('earpiece'));

    await call(`/v1/calls/${rung!.id}/accept`, {}, sara.tokens.accessToken);
    await waitFor(() => expect(status()).toMatch(/^0:0\d$/), { timeout: 5000 });

    fireEvent.press(screen.getByLabelText('Mute'));
    await waitFor(() => expect(screen.getByLabelText('Unmute')).toBeTruthy());
    expect(lastRoom().localParticipant.isMicrophoneEnabled).toBe(false);
    fireEvent.press(screen.getByLabelText('Speaker'));
    await waitFor(() => expect(audio.__outputs.selected.at(-1)).toBe('speaker'));
    expect(screen.getByLabelText('Speaker on')).toBeTruthy();

    fireEvent.press(screen.getByTestId('hang-up'));
    await waitFor(async () => expect((await getCall(sara, rung!.id)).status).toBe('ended'));
    expect((await getCall(sara, rung!.id)).outcome).toBe('completed');
    await waitFor(() => expect(screen.queryByTestId('call-screen')).toBeNull());
    expect(lastRoom().disconnected).toBe(true);
    const line = await screen.findByTestId('call-line');
    expect(within(line).getByText(/^Voice call · /)).toBeTruthy();
    expect(within(line).getByLabelText('Call back (voice)')).toBeTruthy();
  });

  it('an incoming video call rings the phone; answer it, see them, flip the camera; they hang up and the screen closes', async () => {
    const ali = await user('Ali'), sara = await user('Sara');
    const conv = await direct(ali, sara);
    const vibrate = jest.spyOn(Vibration, 'vibrate');
    launchAs(ali);
    await screen.findByLabelText(/^Chat with Sara/);
    const started = await call('/v1/calls', { conversationId: conv, media: 'video' }, sara.tokens.accessToken);
    const ring = await screen.findByTestId('incoming-call', {}, { timeout: 8000 });
    expect(within(ring).getByText(/Incoming video call/)).toBeTruthy();
    expect(within(ring).getByText('Sara')).toBeTruthy();
    expect(vibrate).toHaveBeenCalled();

    fireEvent.press(within(ring).getByLabelText('Accept'));
    expect(await screen.findByTestId('call-screen')).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId('incoming-call')).toBeNull());
    await waitFor(async () => expect((await getCall(sara, started.call.id)).participants.find((p) => p.userId === ali.id)?.state).toBe('joined'));
    // My camera is on; a video call uses the loudspeaker.
    await waitFor(() => expect(lastRoom().localParticipant.isCameraEnabled).toBe(true));
    await waitFor(() => expect(audio.__outputs.selected.at(-1)).toBe('speaker'));
    // Before Sara's camera is on: her photo in the middle and me in the corner, not two small tiles.
    expect(await screen.findByTestId('local-video')).toBeTruthy();
    expect(screen.queryAllByTestId('call-tile')).toHaveLength(0);
    // Sara's phone joins the room with her camera on: she fills the screen, I'm in the corner.
    act(() => { lastRoom().__join(sara.id, { video: true }); });
    expect(await screen.findByTestId('local-video')).toBeTruthy();
    // Over her video, a tap hides the buttons and another brings them back (QA #18).
    fireEvent.press(screen.getByTestId('call-video-tap'));
    await waitFor(() => expect(screen.queryByTestId('hang-up')).toBeNull());
    fireEvent.press(screen.getByLabelText('Show call controls'));
    expect(await screen.findByTestId('hang-up')).toBeTruthy();
    // Sara shares her screen from the web app: it fills the phone's screen, uncropped, and says so (QA #05).
    act(() => {
      const p = lastRoom().remoteParticipants.get(sara.id) as unknown as { pubs: Record<string, unknown> };
      p.pubs.screen_share = { isMuted: false, track: { kind: 'video' } };
      lastRoom().emit('trackSubscribed', {}, {}, p);
    });
    expect(await screen.findByTestId('screen-share')).toBeTruthy();
    expect(screen.getByText(/is sharing their screen$/)).toBeTruthy();
    // QA TC-04: a notice says who started; TC-05: her camera stays on beside her screen, in its own tile.
    expect(within(screen.getByTestId('share-notice')).getByText('Sara started sharing their screen')).toBeTruthy();
    const cam = screen.getByTestId('float-presenter');
    expect(within(cam).getByText('Sara')).toBeTruthy();
    expect(screen.getByTestId('local-video')).toBeTruthy();
    // Her tile and mine don't sit on top of each other: mine moves aside when hers appears (found on the emulator).
    const place = (id: string) => JSON.stringify(StyleSheet.flatten(screen.getByTestId(id).props.style).transform);
    await waitFor(() => expect(place('local-video')).not.toBe(place('float-presenter')));
    // TC-06: tapping a floating tile makes it the big view; the screen moves into a tile, and back.
    fireEvent(cam, 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(await screen.findByTestId('main-video')).toBeTruthy();
    expect(screen.getByLabelText('Sara')).toBeTruthy();
    expect(screen.queryByTestId('screen-share')).toBeNull();
    fireEvent(screen.getByTestId('float-screen'), 'accessibilityAction', { nativeEvent: { actionName: 'activate' } });
    expect(await screen.findByTestId('screen-share')).toBeTruthy();
    act(() => {
      const p = lastRoom().remoteParticipants.get(sara.id) as unknown as { pubs: Record<string, unknown> };
      delete p.pubs.screen_share;
      lastRoom().emit('trackUnsubscribed', {}, {}, p);
    });
    await waitFor(() => expect(screen.queryByTestId('screen-share')).toBeNull());
    expect(within(screen.getByTestId('share-notice')).getByText('Sara stopped sharing their screen')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Flip'));
    await waitFor(() => expect(lastRoom().localParticipant.pubs.camera?.track.facingMode).toBe('environment'));

    await call(`/v1/calls/${started.call.id}/leave`, {}, sara.tokens.accessToken);
    await waitFor(() => expect(status()).toBe('Call ended'), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByTestId('call-screen')).toBeNull(), { timeout: 9000 });
  });

  it('share my screen from the phone (QA #17): iPhone waits for Start Broadcast; stopping from the status bar stops it; Android saying no is fine', async () => {
    const ali = await user('Ali'), sara = await user('Sara');
    await direct(ali, sara);
    launchAs(ali);
    fireEvent.press(await screen.findByLabelText(/^Chat with Sara/));
    fireEvent.press(await screen.findByLabelText('Voice call'));
    await screen.findByTestId('call-screen');
    const me = () => lastRoom().localParticipant as unknown as { isScreenShareEnabled: boolean };
    // iPhone: Apple's broadcast sheet opens; nothing is shared until the person taps Start Broadcast.
    fireEvent.press(await screen.findByLabelText('Share screen'));
    await waitFor(() => expect(NativeModules.YaysBroadcast.showPicker).toHaveBeenCalled());
    expect(await screen.findByLabelText('Tap “Start Broadcast”')).toBeTruthy();
    expect(me().isScreenShareEnabled).toBe(false);
    act(() => { DeviceEventEmitter.emit('broadcastStarted'); });
    expect(await screen.findByTestId('my-share-chip')).toBeTruthy();
    expect(me().isScreenShareEnabled).toBe(true);
    // Stop from the app.
    fireEvent.press(screen.getByLabelText('Stop sharing'));
    await waitFor(() => expect(screen.queryByTestId('my-share-chip')).toBeNull());
    expect(me().isScreenShareEnabled).toBe(false);
    // Start again, then stop it from the iPhone's red status bar: the extension says so, and the app stops too.
    fireEvent.press(screen.getByLabelText('Share screen'));
    await screen.findByLabelText('Tap “Start Broadcast”');
    act(() => { DeviceEventEmitter.emit('broadcastStarted'); });
    await screen.findByTestId('my-share-chip');
    act(() => { DeviceEventEmitter.emit('broadcastStopped'); });
    await waitFor(() => expect(screen.queryByTestId('my-share-chip')).toBeNull());
    expect(me().isScreenShareEnabled).toBe(false);
    expect(screen.getByLabelText('Share screen')).toBeTruthy();

    // Android: its own "Start recording or casting?" sheet; saying no is a choice, not an error.
    const os = jest.replaceProperty(Platform, 'OS', 'android');
    const LP = (lk as unknown as { __LocalParticipant: { __screenShareError?: string } }).__LocalParticipant;
    LP.__screenShareError = 'NotAllowedError';
    fireEvent.press(screen.getByLabelText('Share screen'));
    await waitFor(() => expect(screen.getByLabelText('Share screen')).toBeTruthy());
    expect(screen.queryByText(/Could not share your screen/)).toBeNull();
    LP.__screenShareError = undefined;
    fireEvent.press(screen.getByLabelText('Share screen'));
    expect(await screen.findByTestId('my-share-chip')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Stop sharing'));
    await waitFor(() => expect(screen.queryByTestId('my-share-chip')).toBeNull());
    os.restore();

    fireEvent.press(screen.getByTestId('hang-up'));
    await waitFor(() => expect(screen.queryByTestId('call-screen')).toBeNull());
  });

  it('decline an incoming call: the caller sees it declined', async () => {
    const ali = await user('Ali'), sara = await user('Sara');
    const conv = await direct(ali, sara);
    launchAs(ali);
    await screen.findByLabelText(/^Chat with Sara/);
    const started = await call('/v1/calls', { conversationId: conv, media: 'voice' }, sara.tokens.accessToken);
    fireEvent.press(within(await screen.findByTestId('incoming-call', {}, { timeout: 8000 })).getByLabelText('Decline'));
    await waitFor(async () => expect((await getCall(sara, started.call.id)).outcome).toBe('declined'));
    await waitFor(() => expect(screen.queryByTestId('incoming-call')).toBeNull());
  });

  it('a missed call: the Calls tab shows it in red with a badge, and calls back', async () => {
    const ali = await user('Ali'), sara = await user('Sara');
    const conv = await direct(ali, sara);
    const started = await call('/v1/calls', { conversationId: conv, media: 'voice' }, sara.tokens.accessToken);
    // Nobody answers: the server gives up after the ring time.
    await waitFor(async () => expect((await getCall(sara, started.call.id)).outcome).toBe('missed'), { timeout: 15000, interval: 500 });
    launchAs(ali);
    expect(await screen.findByLabelText(/1 missed call/, {}, { timeout: 8000 })).toBeTruthy();
    fireEvent.press(screen.getByRole('tab', { name: /^Calls/ }));
    const row = await screen.findByTestId('call-row');
    expect(within(row).getByLabelText(/^Sara, Missed, /)).toBeTruthy();
    fireEvent.press(within(row).getByLabelText('Call Sara (voice)'));
    expect(await screen.findByTestId('call-screen')).toBeTruthy();
    await waitFor(async () => expect((await live(sara))[0]?.participants.find((p) => p.userId === sara.id)?.state).toBe('ringing'));
    fireEvent.press(screen.getByTestId('hang-up'));
    await waitFor(async () => expect(await live(sara)).toEqual([]));
  });

  it('a group call already going on: Join from the chat, see who is on it, ring someone else in', async () => {
    const ali = await user('Ali'), sara = await user('Sara'), omar = await user('Omar'), hina = await user('Hina');
    const g = await call('/v1/groups', { name: 'Trip', memberIds: [ali.id, omar.id, hina.id] }, sara.tokens.accessToken);
    await say(sara, g.id, 'Calling everyone');
    const started = await call('/v1/calls', { conversationId: g.id, media: 'voice' }, sara.tokens.accessToken);
    await call(`/v1/calls/${started.call.id}/accept`, {}, omar.tokens.accessToken);
    await call(`/v1/calls/${started.call.id}/decline`, {}, hina.tokens.accessToken);
    launchAs(ali);
    // The ring is still on screen; take it from the chat instead.
    fireEvent.press(within(await screen.findByTestId('incoming-call', {}, { timeout: 8000 })).getByLabelText('Message'));
    fireEvent.press(await screen.findByLabelText(/^Join voice call/, {}, { timeout: 8000 }));
    expect(await screen.findByTestId('call-screen')).toBeTruthy();
    await waitFor(() => expect(status()).toMatch(/^\d+:\d\d · 3 on the call$/), { timeout: 5000 });
    expect(screen.getByLabelText('On the call')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Add people'));
    fireEvent.press(await screen.findByLabelText('Ring Hina'));
    await waitFor(async () => expect((await getCall(sara, started.call.id)).participants.find((p) => p.userId === hina.id)?.state).toBe('ringing'));
    fireEvent.press(screen.getByLabelText('Close'));
    // Minimise to use the app; the bar brings the call back.
    fireEvent.press(screen.getByLabelText('Minimise call'));
    fireEvent.press(await screen.findByLabelText('Back to call'));
    fireEvent.press(await screen.findByTestId('hang-up'));
    await waitFor(async () => expect((await getCall(sara, started.call.id)).participants.find((p) => p.userId === ali.id)?.state).toBe('left'));
  });
});
