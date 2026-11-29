import { openAirPlayPicker, prepareAirPlaySource } from './airplay.client';

test('preserves the MSE source, replaces stale alternatives, and re-enables AirPlay after HLS attach', () => {
  const video = document.createElement('video');
  video.innerHTML = '<source src="blob:https://home.example.test/current" type="video/mp4"><source src="https://old.example/old.m3u8">';
  video.disableRemotePlayback = true;
  video.setAttribute('disableremoteplayback', '');
  prepareAirPlaySource(video, 'https://cdn.example/new.m3u8?token=123', true);
  const sources = video.querySelectorAll('source');
  expect(sources).toHaveLength(2);
  expect(sources[0].src).toMatch(/^blob:/);
  expect(sources[1].src).toBe('https://cdn.example/new.m3u8?token=123');
  expect(sources[1].type).toBe('application/vnd.apple.mpegurl');
  expect(video.disableRemotePlayback).toBe(false);
  expect(video.hasAttribute('disableremoteplayback')).toBe(false);
  prepareAirPlaySource(video, 'https://cdn.example/next.m3u8', true);
  expect(video.querySelectorAll('source')).toHaveLength(2);
  expect(video.querySelectorAll('source')[1].src).toContain('/next.m3u8');
});

test('opens the native picker synchronously even without a device-discovery event', () => {
  const video = document.createElement('video');
  const picker = jest.fn();
  Object.assign(video, { webkitShowPlaybackTargetPicker: picker });
  expect(openAirPlayPicker(video)).toBe(true);
  expect(picker).toHaveBeenCalledTimes(1);
});

test('does not pretend unsupported browsers offer AirPlay', () => {
  expect(openAirPlayPicker(document.createElement('video'))).toBe(false);
});
