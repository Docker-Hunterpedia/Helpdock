/**
 * Which system and browser this is, from the user agent. Used only to choose
 * words and install steps; what the browser *can* do is feature-detected.
 */

export type System = 'iphone' | 'ipad' | 'android' | 'mac' | 'windows' | 'linux' | 'other';

export function systemOf(userAgent: string, maxTouchPoints = 0): System {
  if (/Android/.test(userAgent)) return 'android';
  if (/iPhone|iPod/.test(userAgent)) return 'iphone';
  if (/iPad/.test(userAgent)) return 'ipad';
  // iPadOS asks for the desktop site as a Mac; no Mac has a touch screen.
  if (/Macintosh|Mac OS X/.test(userAgent)) return maxTouchPoints > 1 ? 'ipad' : 'mac';
  if (/Windows/.test(userAgent)) return 'windows';
  if (/Linux/.test(userAgent)) return 'linux';

  return 'other';
}

export function browserOf(userAgent: string): string {
  if (/Edg\/|EdgA\/|EdgiOS\//.test(userAgent)) return 'Edge';
  if (/Firefox\/|FxiOS\//.test(userAgent)) return 'Firefox';
  if (/Chrome\/|CriOS\//.test(userAgent)) return 'Chrome';
  if (/Safari\//.test(userAgent)) return 'Safari';

  return 'Browser';
}

const SYSTEM_NAMES: Record<System, string> = {
  iphone: 'iPhone',
  ipad: 'iPad',
  android: 'Android',
  mac: 'Mac',
  windows: 'Windows',
  linux: 'Linux',
  // Never drawn alone by a system that names itself; a label needs some word.
  other: 'this device',
};

export const systemName = (system: System): string => SYSTEM_NAMES[system];
