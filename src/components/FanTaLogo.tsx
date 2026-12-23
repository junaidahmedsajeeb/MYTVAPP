import React from 'react';

interface FanTaLogoProps {
  size?: 'sm' | 'md' | 'lg';
}

export const FanTaLogo: React.FC<FanTaLogoProps> = ({ size = 'md' }) => {
  const iconClass =
    size === 'lg' ? 'w-9 h-9' : size === 'sm' ? 'w-6 h-6' : 'w-7 h-7';
  const textClass =
    size === 'lg'
      ? 'text-3xl sm:text-4xl'
      : size === 'sm'
        ? 'text-lg'
        : 'text-2xl';

  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap shrink-0 select-none">
      <svg
        viewBox="0 0 40 40"
        className={`${iconClass} shrink-0`}
        aria-hidden="true"
      >
        <defs>
          <linearGradient id="fantaMarkGrad" x1="0%" y1="0%" x2="100%" y2="100%">
            <stop offset="0%" stopColor="#FB923C" />
            <stop offset="55%" stopColor="#F97316" />
            <stop offset="100%" stopColor="#EA580C" />
          </linearGradient>
        </defs>
        <rect
          x="1"
          y="1"
          width="38"
          height="38"
          rx="11"
          fill="#141821"
          stroke="url(#fantaMarkGrad)"
          strokeOpacity="0.55"
          strokeWidth="1.5"
        />
        <path
          d="M14 11.5 L27.5 20 L14 28.5 Z"
          fill="url(#fantaMarkGrad)"
        />
        <path
          d="M25 13 A11 11 0 0 1 31.5 19.5"
          fill="none"
          stroke="#F8FAFC"
          strokeWidth="2.2"
          strokeLinecap="round"
        />
        <path
          d="M27.5 9.2 A15.5 15.5 0 0 1 35 17.5"
          fill="none"
          stroke="#F8FAFC"
          strokeOpacity="0.55"
          strokeWidth="1.9"
          strokeLinecap="round"
        />
      </svg>
      <span
        className={`font-display ${textClass} font-bold tracking-[-0.03em] leading-none`}
      >
        <span className="text-[#F8FAFC]">Fan</span>
        <span className="bg-gradient-to-r from-[#FB923C] via-[#F97316] to-[#F59E0B] bg-clip-text text-transparent">
          Ta
        </span>
      </span>
    </span>
  );
};
