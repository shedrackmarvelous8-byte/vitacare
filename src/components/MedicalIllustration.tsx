import { useState } from 'react';
import {
  Activity,
  Brain,
  Droplets,
  HeartPulse,
  Pill,
  Stethoscope,
  Thermometer,
  Wind,
} from 'lucide-react';
import { MEDICAL_ASSETS } from '../data/assetCatalogue';

interface MedicalIllustrationProps {
  assetId: string;
  alt: string;
  className?: string;
  containerClassName?: string;
}

function getFallbackIcon(assetId: string) {
  if (/fever|temp/i.test(assetId)) return Thermometer;
  if (/lung|breath|chest|sneeze|respir/i.test(assetId)) return Wind;
  if (/brain|neuro|head/i.test(assetId)) return Brain;
  if (/kidney|blood|renal|hydrat/i.test(assetId)) return Droplets;
  if (/med|pill|rx|liver|stomach/i.test(assetId)) return Pill;
  if (/doctor|check|consult/i.test(assetId)) return Stethoscope;
  if (/vital|ecg|pressure/i.test(assetId)) return Activity;
  return HeartPulse;
}

export function MedicalIllustration({
  assetId,
  alt,
  className = 'w-full h-full object-contain',
  containerClassName = '',
}: MedicalIllustrationProps) {
  const [failed, setFailed] = useState(false);
  const src = MEDICAL_ASSETS[assetId];
  const Icon = getFallbackIcon(assetId);

  if (!src || failed) {
    return (
      <div
        className={`flex items-center justify-center rounded-2xl bg-[#FCE9D9]/80 text-[#C44736] p-2 ${containerClassName}`}
        role="img"
        aria-label={alt}
      >
        <Icon className="w-7 h-7 sm:w-8 sm:h-8 shrink-0" strokeWidth={1.9} aria-hidden="true" />
      </div>
    );
  }

  return (
    <div className={`flex items-center justify-center overflow-hidden ${containerClassName}`}>
      <img
        src={src}
        alt={alt}
        referrerPolicy="no-referrer"
        loading="eager"
        decoding="async"
        onError={() => setFailed(true)}
        className={className}
      />
    </div>
  );
}
