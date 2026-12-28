import { z } from 'zod';

/** The phone an application was sent from, as the app reports it. */
export const applicantDeviceSchema = z.object({
  brand: z.string().trim().max(60).optional(),
  model: z.string().trim().max(100).optional(),
  os: z.string().trim().max(40).optional(),
  appVersion: z.string().trim().max(20).optional(),
});

export type ApplicantDevice = z.infer<typeof applicantDeviceSchema>;

/** "Samsung SM-A546B · Android 14 · DandoEv app 1.1.2". Falls back to the user-agent (website, older app versions). */
export function applicantDeviceLabel(device: ApplicantDevice | undefined, ua: string | null): string {
  if (!device?.model) return describeDevice(ua, 'web');
  const { brand, model, os, appVersion } = device;
  const name = brand && !model.toLowerCase().startsWith(brand.toLowerCase()) ? `${brand} ${model}` : model;
  return [name, os, `DandoEv app${appVersion ? ` ${appVersion}` : ''}`].filter(Boolean).join(' · ');
}

/** A short human label from a user-agent string, e.g. "Chrome on Windows" or "Android · DandoEv app". */
export function describeDevice(ua: string | null, channel: string): string {
  if (!ua) return channel === 'mobile' ? 'DandoEv app' : 'Web browser';
  const app = /^DandoEv\/[^ ]+ \(([^;)]+)(?:;\s*([^)]+))?\)/i.exec(ua);
  if (app) return `${app[2]?.trim() || app[1].trim()} · DandoEv app`;
  if (channel === 'mobile') return /iPhone|iOS|CFNetwork|Darwin/i.test(ua) ? 'iPhone · DandoEv app' : 'Android · DandoEv app';
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Chrome\//.test(ua) ? 'Chrome' : /Firefox\//.test(ua) ? 'Firefox' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
  const os = /Windows/.test(ua) ? 'Windows' : /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iPhone' : /Mac OS X/.test(ua) ? 'Mac' : /Linux/.test(ua) ? 'Linux' : null;
  return os ? `${browser} on ${os}` : browser;
}
