import React from 'react';

/**
 * Pure vector <path> "NEW" badge matching LibTV's exact cyan-blue pill style.
 * Zero DOM text nodes -> 100% immune to browser auto-translation extensions.
 */
export const NewBadge: React.FC = () => (
  <svg
    width="34"
    height="17"
    viewBox="0 0 34 17"
    fill="none"
    aria-label="NEW"
    className="shrink-0 inline-block align-middle"
  >
    <rect width="34" height="17" rx="4.5" fill="rgba(14, 165, 233, 0.22)" />
    {/* Vector N */}
    <path
      d="M6.2 12V5H7.5L10.7 9.8V5H11.9V12H10.6L7.4 7.2V12H6.2Z"
      fill="#7DD3FC"
    />
    {/* Vector E */}
    <path
      d="M14.1 12V5H18.9V6.1H15.4V7.9H18.4V9H15.4V10.9H19V12H14.1Z"
      fill="#7DD3FC"
    />
    {/* Vector W */}
    <path
      d="M21.9 12L20.4 5H21.7L22.6 10.1L23.9 5H25.1L26.4 10.1L27.3 5H28.6L27.1 12H25.8L24.5 7L23.2 12H21.9Z"
      fill="#7DD3FC"
    />
  </svg>
);
