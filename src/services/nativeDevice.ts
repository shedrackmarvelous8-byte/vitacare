import { getNativeBridge } from '../config/api';

export type NativePermissionState =
  | 'granted'
  | 'denied'
  | 'permanently_denied'
  | 'not_requested'
  | 'unsupported';

export type LocationFixErrorCode =
  | 'PERMISSION_DENIED'
  | 'PERMANENTLY_DENIED'
  | 'GPS_DISABLED'
  | 'TIMEOUT'
  | 'UNAVAILABLE';

export type LocationFixResult =
  | {
      ok: true;
      lat: number;
      lng: number;
      accuracy?: number;
      provider: string;
    }
  | {
      ok: false;
      code: LocationFixErrorCode;
      message: string;
      canOpenAppSettings?: boolean;
      canOpenLocationSettings?: boolean;
    };

export function hasNativeMicBridge(): boolean {
  const bridge = getNativeBridge();
  return Boolean(bridge && typeof bridge.startSpeechRecognition === 'function');
}

export function hasNativeLocationBridge(): boolean {
  const bridge = getNativeBridge();
  return Boolean(bridge && typeof bridge.getCurrentLocation === 'function');
}

export function getNativeMicrophonePermissionState(): NativePermissionState {
  const bridge = getNativeBridge();
  if (!bridge?.getMicrophonePermissionState) return 'unsupported';
  try {
    return bridge.getMicrophonePermissionState();
  } catch {
    return 'unsupported';
  }
}

export function getNativeLocationPermissionState(): NativePermissionState {
  const bridge = getNativeBridge();
  if (!bridge?.getLocationPermissionState) return 'unsupported';
  try {
    return bridge.getLocationPermissionState();
  } catch {
    return 'unsupported';
  }
}

export function isNativeLocationServicesEnabled(): boolean | null {
  const bridge = getNativeBridge();
  if (!bridge?.isLocationServicesEnabled) return null;
  try {
    return Boolean(bridge.isLocationServicesEnabled());
  } catch {
    return null;
  }
}

export function openNativeAppSettings(): boolean {
  const bridge = getNativeBridge();
  if (!bridge?.openAppSettings) return false;
  try {
    bridge.openAppSettings();
    return true;
  } catch {
    return false;
  }
}

export function openNativeLocationSettings(): boolean {
  const bridge = getNativeBridge();
  if (!bridge?.openLocationSettings) return false;
  try {
    bridge.openLocationSettings();
    return true;
  } catch {
    return false;
  }
}

export async function requestDeviceLocation(timeoutMs = 15_000): Promise<LocationFixResult> {
  const bridge = getNativeBridge();
  if (bridge?.getCurrentLocation) {
    return new Promise<LocationFixResult>((resolve) => {
      let settled = false;
      const finish = (result: LocationFixResult) => {
        if (settled) return;
        settled = true;
        window.removeEventListener('vitecareLocationResult', onResult as EventListener);
        clearTimeout(guardTimer);
        resolve(result);
      };

      const onResult = (event: CustomEvent<{
        ok: boolean;
        lat?: number;
        lng?: number;
        accuracy?: number;
        provider?: string;
        code?: string;
        message?: string;
      }>) => {
        const d = event.detail;
        if (d?.ok && typeof d.lat === 'number' && typeof d.lng === 'number' && Number.isFinite(d.lat) && Number.isFinite(d.lng)) {
          finish({
            ok: true,
            lat: d.lat,
            lng: d.lng,
            accuracy: typeof d.accuracy === 'number' ? d.accuracy : undefined,
            provider: d.provider || 'android',
          });
          return;
        }
        const code = (d?.code || 'UNAVAILABLE') as LocationFixErrorCode;
        finish({
          ok: false,
          code,
          message: d?.message || 'Unable to retrieve your Android GPS location.',
          canOpenAppSettings: code === 'PERMANENTLY_DENIED',
          canOpenLocationSettings: code === 'GPS_DISABLED',
        });
      };

      const guardTimer = setTimeout(() => {
        finish({
          ok: false,
          code: 'TIMEOUT',
          message:
            'Timed out waiting for Android GPS location. Ensure Location Services are enabled and retry, or select your State and LGA manually.',
          canOpenLocationSettings: true,
        });
      }, timeoutMs + 5_000);

      window.addEventListener('vitecareLocationResult', onResult as EventListener);
      try {
        bridge.getCurrentLocation!(timeoutMs);
      } catch {
        finish({
          ok: false,
          code: 'UNAVAILABLE',
          message: 'Unable to contact Android GPS services. Please select your State and LGA manually.',
        });
      }
    });
  }

  if (typeof navigator === 'undefined' || !navigator.geolocation) {
    return {
      ok: false,
      code: 'UNAVAILABLE',
      message: 'Device geolocation is not supported on this browser or device. Select your State and LGA manually below.',
    };
  }

  return new Promise<LocationFixResult>((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        resolve({
          ok: true,
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: pos.coords.accuracy,
          provider: 'browser',
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          resolve({
            ok: false,
            code: 'PERMISSION_DENIED',
            message:
              'Location permission was denied. Enable location access in your browser/device settings to find nearby facilities, or select your State and LGA manually.',
          });
        } else if (err.code === err.TIMEOUT) {
          resolve({
            ok: false,
            code: 'TIMEOUT',
            message:
              'Could not determine your GPS location in time. Check that GPS/Location is turned on and retry, or choose your State and LGA manually.',
          });
        } else {
          resolve({
            ok: false,
            code: 'UNAVAILABLE',
            message:
              err.message ||
              'Your device location is currently unavailable. Turn on GPS or select your State and LGA manually.',
          });
        }
      },
      { timeout: timeoutMs, enableHighAccuracy: true, maximumAge: 60_000 }
    );
  });
}
