import React from 'react';

const S = ({ size = 20, children, ...rest }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" {...rest}>{children}</svg>
);

export const IconCamera = (p) => <S {...p}><path d="M4 8h3l1.8-2.6h6.4L17 8h3v11H4z" /><circle cx="12" cy="13.3" r="3.3" /></S>;
export const IconImage = (p) => <S {...p}><rect x="3" y="4" width="18" height="16" rx="3" /><circle cx="8.6" cy="9.6" r="1.6" /><path d="M21 15.5l-4.8-4.8L5.5 20" /></S>;
export const IconPhone = (p) => <S {...p}><rect x="7" y="2.5" width="10" height="19" rx="2.6" /><path d="M11 18.4h2" /></S>;
export const IconArrowRight = (p) => <S {...p}><path d="M5 12h14M13 6l6 6-6 6" /></S>;
export const IconArrowLeft = (p) => <S {...p}><path d="M19 12H5M11 6l-6 6 6 6" /></S>;
export const IconClose = (p) => <S {...p}><path d="M6 6l12 12M18 6L6 18" /></S>;
export const IconCheck = (p) => <S {...p}><path d="M4.5 12.5l5 5 10-11" /></S>;
export const IconSpark = (p) => <S {...p}><path d="M12 3l1.9 5.4L19.5 10l-5.6 1.6L12 17l-1.9-5.4L4.5 10l5.6-1.6z" /><path d="M18.5 16.5l.8 2.2 2.2.8-2.2.8-.8 2.2-.8-2.2-2.2-.8 2.2-.8z" /></S>;
export const IconHistory = (p) => <S {...p}><path d="M4 12a8 8 0 1 0 2.4-5.7L4 8.6" /><path d="M4 4v4.6h4.6" /><path d="M12 8v4.4l2.8 1.8" /></S>;
export const IconTrash = (p) => <S {...p}><path d="M4 7h16M9.5 7V4.8h5V7M6.5 7l.9 12.2h9.2L17.5 7M10 10.5v5.5M14 10.5v5.5" /></S>;
export const IconChat = (p) => <S {...p}><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h11A2.5 2.5 0 0 1 20 6.5v7a2.5 2.5 0 0 1-2.5 2.5H11l-4.6 3.6V16H6.5A2.5 2.5 0 0 1 4 13.5z" /><path d="M8.5 9h7M8.5 12h4.5" /></S>;
export const IconSend = (p) => <S {...p}><path d="M12 19V5M6 11l6-6 6 6" /></S>;
export const IconRefresh = (p) => <S {...p}><path d="M20 11a8 8 0 0 0-14.3-3.6L4 9.4" /><path d="M4 4.5v5h5" /><path d="M4 13a8 8 0 0 0 14.3 3.6L20 14.6" /><path d="M20 19.5v-5h-5" /></S>;
export const IconBulb = (p) => <S {...p}><path d="M9 18h6M10 21h4" /><path d="M8.2 15.2a6 6 0 1 1 7.6 0c-.6.5-.8 1-.8 1.8H9c0-.8-.2-1.3-.8-1.8z" /></S>;
export const IconShield = (p) => <S {...p}><path d="M12 3l7.5 3v5.6c0 4.4-3 8.2-7.5 9.4-4.5-1.2-7.5-5-7.5-9.4V6z" /><path d="M8.6 12.2l2.3 2.3 4.5-4.8" /></S>;
export const IconClock = (p) => <S {...p}><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 1.9" /></S>;
export const IconPencil = (p) => <S {...p}><path d="M4 20l.9-4.2L16.4 4.3a1.8 1.8 0 0 1 2.6 0l.7.7a1.8 1.8 0 0 1 0 2.6L8.2 19.1z" /><path d="M14.8 5.9l3.3 3.3" /></S>;
export const IconPlay = (p) => <S {...p}><path d="M8 5.5l11 6.5-11 6.5z" /></S>;
export const IconPause = (p) => <S {...p}><path d="M8.5 5.5v13M15.5 5.5v13" /></S>;
export const IconReset = (p) => <S {...p}><path d="M4.5 11.5a7.5 7.5 0 1 1 2.2 5.6" /><path d="M4.5 5.5v6h6" /></S>;
export const IconGrid = (p) => <S {...p}><rect x="4" y="4" width="16" height="16" rx="2.5" /><path d="M4 9.5h16M4 14.5h16M9.5 4v16M14.5 4v16" /></S>;
export const IconSliders = (p) => <S {...p}><path d="M5 7h14M5 12h14M5 17h14" /><circle cx="9" cy="7" r="1.8" fill="currentColor" stroke="none" /><circle cx="15" cy="12" r="1.8" fill="currentColor" stroke="none" /><circle cx="8" cy="17" r="1.8" fill="currentColor" stroke="none" /></S>;
export const IconTable = (p) => <S {...p}><rect x="3.5" y="5" width="17" height="14" rx="2.5" /><path d="M3.5 10h17M3.5 14.5h17M9.5 5v14" /></S>;
export const IconAlert = (p) => <S {...p}><path d="M12 4l9 16H3z" /><path d="M12 10v4.5M12 17.4v.2" /></S>;
export const IconLock = (p) => <S {...p}><rect x="5" y="10.5" width="14" height="10" rx="2.5" /><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" /></S>;
export const IconExpand = (p) => <S {...p}><path d="M8 3H3v5M16 3h5v5M21 16v5h-5M3 16v5h5" /></S>;
export const IconDownload = (p) => <S {...p}><path d="M12 3v12M7 10l5 5 5-5M4 20h16" /></S>;


/** Pure-colour brand mark: four overlapping colour fields, no letter, no metaphor. */
export function BrandMark({ size = 40 }) {
  return (
    <span className="brand-mark" aria-hidden="true" style={{ width: size, height: size }}>
      <svg viewBox="0 0 40 40" width={size} height={size} aria-hidden="true">
        <defs>
          <clipPath id="kq-mark-clip"><rect width="40" height="40" rx="12" /></clipPath>
        </defs>
        <g clipPath="url(#kq-mark-clip)">
          <rect width="40" height="40" fill="#fff4e8" />
          <circle cx="13" cy="14" r="11" fill="#f06a3c" />
          <circle cx="27" cy="12" r="10" fill="#ffb648" fillOpacity=".92" />
          <circle cx="27" cy="27" r="11" fill="#2aa39d" />
          <circle cx="12" cy="28" r="8" fill="#6b8df0" fillOpacity=".9" />
          <circle cx="20" cy="20" r="5" fill="#fff4e8" fillOpacity=".85" />
        </g>
      </svg>
    </span>
  );
}

/** Tutor avatar: a soft gradient squircle with the 窍 mark and a tiny spark. */
export function KaiQiaoAvatar({ size = 34, className = '' }) {
  const glyph = Math.max(12, Math.round(size * 0.5));
  const spark = Math.max(8, Math.round(size * 0.34));
  return (
    <span className={`kq-avatar ${className}`} style={{ width: size, height: size }} aria-hidden="true">
      <span className="kq-avatar-glyph" style={{ fontSize: glyph }}>窍</span>
      <svg className="kq-avatar-spark" width={spark} height={spark} viewBox="0 0 12 12" aria-hidden="true">
        <path d="M6 .8l1.4 3.8L11.2 6 7.4 7.4 6 11.2 4.6 7.4.8 6l3.8-1.4z" fill="currentColor" />
      </svg>
    </span>
  );
}
