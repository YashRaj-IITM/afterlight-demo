/**
 * ORIGINAL illustrations created for AFTERLIGHT (inline SVG, flat shapes, no external assets).
 * They are placeholders that suggest each synthetic record's subject. They are not
 * reproductions of any existing artwork and carry no attribution. See ui/ASSETS.md.
 */
import { useId } from 'react';
import type { ArtKey } from './catalogue';

const PAPER = '#F4EFE4';

function Scene({ k }: { k: ArtKey }) {
  switch (k) {
    case 'clouds':
      return (
        <>
          <rect width="160" height="120" fill="#E9DCCB" />
          <rect y="0" width="160" height="58" fill="#D9C3AC" opacity="0.7" />
          <ellipse cx="52" cy="34" rx="40" ry="11" fill="#F3E7DA" opacity="0.9" />
          <ellipse cx="108" cy="24" rx="34" ry="8" fill="#C9A88E" opacity="0.6" />
          <ellipse cx="96" cy="46" rx="46" ry="7" fill="#F6EDE2" opacity="0.8" />
          <rect y="78" width="160" height="42" fill="#8F8A73" opacity="0.55" />
          <rect y="76" width="160" height="4" fill="#6F6B5A" opacity="0.6" />
          <rect y="92" width="160" height="28" fill="#A7A58F" opacity="0.5" />
        </>
      );
    case 'fog':
      return (
        <>
          <rect width="160" height="120" fill="#E3E4DD" />
          <rect y="54" width="160" height="66" fill="#C9CDBF" opacity="0.8" />
          <path d="M0 70 Q40 62 80 68 T160 64 V120 H0 Z" fill="#9FA88C" opacity="0.7" />
          <path d="M0 86 Q50 80 100 88 T160 84 V120 H0 Z" fill="#7F8A6C" opacity="0.6" />
          <rect y="40" width="160" height="16" fill="#F2F1EC" opacity="0.7" />
          <path d="M12 96 l3 -14 M22 98 l2 -11 M30 97 l3 -13" stroke="#5F6A50" strokeWidth="1" opacity="0.6" />
        </>
      );
    case 'harbour':
      return (
        <>
          <rect width="160" height="120" fill="#E6D6C6" />
          <rect y="0" width="160" height="62" fill="#C9A98F" opacity="0.6" />
          <circle cx="118" cy="40" r="9" fill="#E9C39A" opacity="0.9" />
          <rect y="66" width="160" height="54" fill="#7D8693" opacity="0.55" />
          <path d="M30 66 h26 l-4 8 h-18 Z" fill="#4D4A47" opacity="0.8" />
          <path d="M42 66 V44" stroke="#4D4A47" strokeWidth="1.2" />
          <path d="M90 68 h18 l-3 6 h-12 Z" fill="#4D4A47" opacity="0.7" />
          <path d="M99 68 V52" stroke="#4D4A47" strokeWidth="1" />
        </>
      );
    case 'willows':
      return (
        <>
          <rect width="160" height="120" fill="#EFEADF" />
          <path d="M56 104 C58 80 60 60 66 40" stroke="#5E5A52" strokeWidth="2" fill="none" />
          <path d="M66 40 C52 54 44 72 40 92 M66 40 C70 60 72 78 70 98 M66 42 C84 54 92 70 96 90" stroke="#77736A" strokeWidth="1" fill="none" />
          <path d="M112 106 C113 88 116 72 120 58 M120 58 C110 70 106 84 104 98 M120 58 C128 72 130 86 128 100" stroke="#8C887E" strokeWidth="1" fill="none" />
          <path d="M20 106 H140" stroke="#8C887E" strokeWidth="1" />
        </>
      );
    case 'mill':
      return (
        <>
          <rect width="160" height="120" fill="#ECE6DA" />
          <path d="M30 100 V44 L80 24 L130 44 V100" stroke="#4E4A44" strokeWidth="1.4" fill="none" />
          <path d="M30 44 H130 M80 24 V100 M50 100 V62 H66 V100" stroke="#6E6A62" strokeWidth="1" fill="none" />
          <circle cx="104" cy="74" r="14" stroke="#6E6A62" strokeWidth="1" fill="none" />
          <path d="M104 60 V88 M90 74 H118" stroke="#6E6A62" strokeWidth="0.8" />
        </>
      );
    case 'figures':
      return (
        <>
          <rect width="160" height="120" fill="#EEE4D8" />
          <circle cx="56" cy="38" r="9" stroke="#8A5A45" strokeWidth="1.2" fill="none" />
          <path d="M56 47 C50 62 48 78 50 100 M56 47 C62 62 66 80 64 100 M56 56 L40 72 M56 56 L72 70" stroke="#8A5A45" strokeWidth="1.2" fill="none" />
          <circle cx="108" cy="44" r="8" stroke="#A0705A" strokeWidth="1" fill="none" />
          <path d="M108 52 C104 66 102 82 104 100 M108 52 C112 66 116 82 114 100" stroke="#A0705A" strokeWidth="1" fill="none" />
        </>
      );
    default:
      return (
        <>
          <rect width="160" height="120" fill="#ECE8DF" />
          <path d="M20 96 L60 56 L88 80 L112 60 L140 96 Z" fill="#CFC8B8" />
        </>
      );
  }
}

/**
 * Museum-style framed artwork, reusable for any record.
 *
 * - `image` (optional): a bundled image documented in ASSETS.md. OBJ-SYN-01 and OBJ-SYN-02 use
 *   AI-generated fictional watercolours; other records use their ORIGINAL placeholder illustration.
 * - The frame is fixed at 4:3 so cards align whatever the source; images are cropped to cover.
 * - Placeholders get a soft paper grain and wash edge (SVG filters, no external files) and are
 *   announced as placeholders to assistive technology.
 */
export function Artwork({ art, title, image, size = 'md' }: { art: ArtKey; title: string; image?: ArtImage; size?: 'xs' | 'sm' | 'md' | 'lg' }) {
  const uid = useId().replace(/:/g, '');
  return (
    <figure className={`artwork artwork-${size}`}>
      <div className="artwork-mat">
        {image ? (
          <img className="artwork-img" src={image.src} alt={image.alt} width={1152} height={864} decoding="async" />
        ) : (
          <svg viewBox="0 0 160 120" role="img" aria-label={`${title}: placeholder illustration, not the artwork`} preserveAspectRatio="xMidYMid slice">
            <defs>
              <filter id={`w${uid}`} x="-5%" y="-5%" width="110%" height="110%">
                <feTurbulence type="fractalNoise" baseFrequency="0.04" numOctaves="2" seed="7" />
                <feDisplacementMap in="SourceGraphic" scale="4" />
                <feGaussianBlur stdDeviation="0.5" />
              </filter>
              <filter id={`g${uid}`}>
                <feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="2" seed="3" />
                <feColorMatrix values="0 0 0 0 0.36  0 0 0 0 0.32  0 0 0 0 0.26  0 0 0 0.10 0" />
              </filter>
            </defs>
            <rect width="160" height="120" fill={PAPER} />
            <g filter={`url(#w${uid})`} opacity="0.92"><Scene k={art} /></g>
            <rect width="160" height="120" filter={`url(#g${uid})`} />
          </svg>
        )}
      </div>
    </figure>
  );
}

export interface ArtImage {
  readonly src: string;
  readonly alt: string;
}
