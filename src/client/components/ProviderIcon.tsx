import React from 'react';
import type { LinkProviderId } from '../../shared/linkProviders';
import { Globe } from 'lucide-react';

interface ProviderIconProps {
  provider?: LinkProviderId | string | null;
  className?: string;
  size?: number;
  brandColor?: string;
  ariaLabel?: string;
}

export const ProviderIcon: React.FC<ProviderIconProps> = ({
  provider,
  className = 'w-4 h-4 shrink-0',
  size = 16,
  brandColor,
  ariaLabel,
}) => {
  const p = (provider || 'generic').toLowerCase();

  switch (p) {
    case 'google-drive':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Google Drive'}
        >
          <path d="M8.28 3.5L1.5 15.22L5.22 21.68L12 9.95L8.28 3.5Z" fill="#0066DA" />
          <path d="M15.72 3.5H8.28L12 9.95H22.5L18.72 3.5H15.72Z" fill="#00AC47" />
          <path d="M12 9.95L5.22 21.68H18.72L22.5 15.22H15.72L12 9.95Z" fill="#EA4335" />
          <path d="M5.22 21.68L8.94 15.22H22.5L18.72 21.68H5.22Z" fill="#FFBA00" />
        </svg>
      );

    case 'google-docs':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Google Docs'}
        >
          <path d="M14 2H6C4.9 2 4 2.9 4 4V20C4 21.1 4.9 22 6 22H18C19.1 22 20 21.1 20 20V8L14 2Z" fill="#4285F4" />
          <path d="M14 2V8H20L14 2Z" fill="#A1C2FA" />
          <rect x="7" y="11" width="10" height="1.5" rx="0.75" fill="#FFFFFF" />
          <rect x="7" y="14" width="10" height="1.5" rx="0.75" fill="#FFFFFF" />
          <rect x="7" y="17" width="6" height="1.5" rx="0.75" fill="#FFFFFF" />
        </svg>
      );

    case 'google-sheets':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Google Sheets'}
        >
          <path d="M14 2H6C4.9 2 4 2.9 4 4V20C4 21.1 4.9 22 6 22H18C19.1 22 20 21.1 20 20V8L14 2Z" fill="#0F9D58" />
          <path d="M14 2V8H20L14 2Z" fill="#87CEAC" />
          <rect x="7.5" y="11" width="9" height="7" rx="1" fill="#FFFFFF" fillOpacity="0.25" stroke="#FFFFFF" strokeWidth="1" />
          <line x1="12" y1="11" x2="12" y2="18" stroke="#FFFFFF" strokeWidth="1" />
          <line x1="7.5" y1="14.5" x2="16.5" y2="14.5" stroke="#FFFFFF" strokeWidth="1" />
        </svg>
      );

    case 'google-slides':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Google Slides'}
        >
          <path d="M14 2H6C4.9 2 4 2.9 4 4V20C4 21.1 4.9 22 6 22H18C19.1 22 20 21.1 20 20V8L14 2Z" fill="#F4B400" />
          <path d="M14 2V8H20L14 2Z" fill="#FCE293" />
          <rect x="7" y="11" width="10" height="7" rx="1" fill="#FFFFFF" fillOpacity="0.4" stroke="#FFFFFF" strokeWidth="1" />
        </svg>
      );

    case 'google-forms':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Google Forms'}
        >
          <path d="M14 2H6C4.9 2 4 2.9 4 4V20C4 21.1 4.9 22 6 22H18C19.1 22 20 21.1 20 20V8L14 2Z" fill="#7248B9" />
          <path d="M14 2V8H20L14 2Z" fill="#C5B3E6" />
          <circle cx="8" cy="12" r="1" fill="#FFFFFF" />
          <rect x="10.5" y="11.25" width="6.5" height="1.5" rx="0.75" fill="#FFFFFF" />
          <circle cx="8" cy="15" r="1" fill="#FFFFFF" />
          <rect x="10.5" y="14.25" width="6.5" height="1.5" rx="0.75" fill="#FFFFFF" />
        </svg>
      );

    case 'google-calendar':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Google Calendar'}
        >
          <rect x="3" y="4" width="18" height="18" rx="2" fill="#FFFFFF" stroke="#4285F4" strokeWidth="2" />
          <path d="M3 8H21V6C21 4.9 20.1 4 19 4H5C3.9 4 3 4.9 3 6V8Z" fill="#4285F4" />
          <rect x="7" y="2" width="2" height="4" rx="1" fill="#1A73E8" />
          <rect x="15" y="2" width="2" height="4" rx="1" fill="#1A73E8" />
          <circle cx="8" cy="13" r="1.5" fill="#EA4335" />
          <circle cx="12" cy="13" r="1.5" fill="#4285F4" />
          <circle cx="16" cy="13" r="1.5" fill="#0F9D58" />
          <circle cx="8" cy="17" r="1.5" fill="#F4B400" />
          <circle cx="12" cy="17" r="1.5" fill="#4285F4" />
        </svg>
      );

    case 'gmail':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Gmail'}
        >
          <path d="M20 4H4C2.9 4 2 4.9 2 6V18C2 19.1 2.9 20 4 20H20C21.1 20 22 19.1 22 18V6C22 4.9 21.1 4 20 4Z" fill="#F2F2F2" />
          <path d="M22 6L12 13L2 6V6C2 4.9 2.9 4 4 4H20C21.1 4 22 4.9 22 6Z" fill="#EA4335" />
          <path d="M2 6V18C2 19.1 2.9 20 4 20H7V10L2 6Z" fill="#4285F4" />
          <path d="M22 6V18C22 19.1 21.1 20 20 20H17V10L22 6Z" fill="#34A853" />
          <path d="M7 10L12 13.5L17 10V20H7V10Z" fill="#FBBC04" fillOpacity="0.8" />
        </svg>
      );

    case 'youtube':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'YouTube'}
        >
          <path
            d="M21.58 7.19C21.36 6.36 20.71 5.71 19.88 5.49C18.39 5.09 12 5.09 12 5.09C12 5.09 5.61 5.09 4.12 5.49C3.29 5.71 2.64 6.36 2.42 7.19C2.02 8.68 2.02 11.78 2.02 11.78C2.02 11.78 2.02 14.88 2.42 16.37C2.64 17.2 3.29 17.85 4.12 18.07C5.61 18.47 12 18.47 12 18.47C12 18.47 18.39 18.47 19.88 18.07C20.71 17.85 21.36 17.2 21.58 16.37C21.98 14.88 21.98 11.78 21.98 11.78C21.98 11.78 21.98 8.68 21.58 7.19Z"
            fill="#FF0000"
          />
          <path d="M10 14.88L15.2 11.78L10 8.68V14.88Z" fill="#FFFFFF" />
        </svg>
      );

    case 'github':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="currentColor"
          className={className}
          aria-label={ariaLabel || 'GitHub'}
        >
          <path
            fillRule="evenodd"
            clipRule="evenodd"
            d="M12 2C6.477 2 2 6.484 2 12.017C2 16.444 4.868 20.198 8.857 21.527C9.357 21.618 9.539 21.31 9.539 21.045C9.539 20.809 9.53 20.183 9.525 19.353C6.743 19.957 6.156 18.016 6.156 18.016C5.701 16.861 5.045 16.554 5.045 16.554C4.137 15.933 5.114 15.945 5.114 15.945C6.117 16.016 6.645 16.977 6.645 16.977C7.536 18.503 8.983 18.062 9.553 17.807C9.644 17.161 9.902 16.721 10.187 16.471C7.967 16.219 5.632 15.361 5.632 11.535C5.632 10.445 6.022 9.554 6.662 8.856C6.559 8.603 6.216 7.588 6.76 6.223C6.76 6.223 7.598 5.955 9.508 7.249C10.305 7.027 11.155 6.916 12.004 6.912C12.853 6.916 13.704 7.027 14.502 7.249C16.411 5.955 17.247 6.223 17.247 6.223C17.793 7.588 17.449 8.603 17.347 8.856C17.989 9.554 18.376 10.445 18.376 11.535C18.376 15.372 16.037 16.216 13.81 16.463C14.168 16.772 14.488 17.384 14.488 18.322C14.488 19.667 14.476 20.751 14.476 21.045C14.476 21.313 14.656 21.624 15.163 21.525C19.148 20.194 22 16.442 22 12.017C22 6.484 17.522 2 12 2Z"
          />
        </svg>
      );

    case 'chatgpt':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'ChatGPT'}
        >
          <path
            d="M20.5 10.5C20.1 7.4 17.7 5 14.6 5C14.1 5 13.6 5.1 13.2 5.3C12.2 3.9 10.6 3 8.8 3C6.1 3 3.8 5 3.4 7.7C3.1 8.2 3 8.8 3 9.4C3 10.4 3.4 11.3 4 12C3.6 12.8 3.4 13.7 3.4 14.6C3.4 17.7 5.8 20.1 8.9 20.1C9.4 20.1 9.9 20 10.3 19.8C11.3 21.2 12.9 22.1 14.7 22.1C17.4 22.1 19.7 20.1 20.1 17.4C20.4 16.9 20.5 16.3 20.5 15.7C20.5 14.7 20.1 13.8 19.5 13.1C19.9 12.3 20.5 11.4 20.5 10.5Z"
            fill="#10A37F"
            fillOpacity="0.2"
            stroke="#10A37F"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="12" cy="12.5" r="3" fill="#10A37F" />
        </svg>
      );

    case 'gemini':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Gemini'}
        >
          <path
            d="M12 2C12 7.52 7.52 12 2 12C7.52 12 12 16.48 12 22C12 16.48 16.48 12 22 12C16.48 12 12 7.52 12 2Z"
            fill="url(#gemini-grad)"
          />
          <defs>
            <linearGradient id="gemini-grad" x1="2" y1="2" x2="22" y2="22" gradientUnits="userSpaceOnUse">
              <stop stopColor="#4E8DF5" />
              <stop offset="0.5" stopColor="#9B72CB" />
              <stop offset="1" stopColor="#D96570" />
            </linearGradient>
          </defs>
        </svg>
      );

    case 'google-ai-studio':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Google AI Studio'}
        >
          <rect x="3" y="3" width="18" height="18" rx="4" fill="#3B82F6" fillOpacity="0.15" stroke="#3B82F6" strokeWidth="1.5" />
          <path d="M12 6L14 10L18 12L14 14L12 18L10 14L6 12L10 10L12 6Z" fill="#3B82F6" />
        </svg>
      );

    case 'notebooklm':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'NotebookLM'}
        >
          <rect x="4" y="3" width="16" height="18" rx="2" fill="#6366F1" fillOpacity="0.15" stroke="#6366F1" strokeWidth="1.5" />
          <path d="M8 8H16M8 12H16M8 16H12" stroke="#6366F1" strokeWidth="1.5" strokeLinecap="round" />
          <circle cx="16" cy="16" r="2" fill="#6366F1" />
        </svg>
      );

    case 'claude':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Claude'}
        >
          <rect x="3" y="3" width="18" height="18" rx="4" fill="#D97757" fillOpacity="0.15" stroke="#D97757" strokeWidth="1.5" />
          <path
            d="M8.5 15.5L12 8.5L15.5 15.5M9.8 13.5H14.2"
            stroke="#D97757"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'notion':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Notion'}
        >
          <rect x="3" y="3" width="18" height="18" rx="3" fill="#FFFFFF" stroke="#000000" strokeWidth="1.5" />
          <path d="M7 6L14 8V18L7 16V6Z" fill="#000000" fillOpacity="0.1" />
          <path d="M8 7.5L16 9.5V17.5L8 15.5V7.5Z" stroke="#000000" strokeWidth="1.5" />
          <path d="M11 9.5V16.5M13.5 10V17" stroke="#000000" strokeWidth="1.5" />
        </svg>
      );

    case 'onedrive':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'OneDrive'}
        >
          <path
            d="M17.5 17.5H7C4.8 17.5 3 15.7 3 13.5C3 11.5 4.5 9.8 6.5 9.5C7.2 6.8 9.6 5 12.5 5C15.8 5 18.5 7.4 19 10.5C20.7 11 22 12.5 22 14.5C22 16.2 20 17.5 17.5 17.5Z"
            fill="#0078D4"
          />
        </svg>
      );

    case 'dropbox':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Dropbox'}
        >
          <path d="M7 3L12 6.5L7 10L2 6.5L7 3Z" fill="#0061FF" />
          <path d="M17 3L22 6.5L17 10L12 6.5L17 3Z" fill="#0061FF" />
          <path d="M7 17L12 13.5L7 10L2 13.5L7 17Z" fill="#0061FF" />
          <path d="M17 17L22 13.5L17 10L12 13.5L17 17Z" fill="#0061FF" />
          <path d="M7 18.5L12 15L17 18.5L12 22L7 18.5Z" fill="#0061FF" fillOpacity="0.75" />
        </svg>
      );

    case 'wikipedia':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Wikipedia'}
        >
          <circle cx="12" cy="12" r="9" fill="#F8F9FA" stroke="#63666A" strokeWidth="1.5" />
          <path
            d="M7 8L9.5 16L12 10L14.5 16L17 8"
            stroke="#1E293B"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      );

    case 'nptel':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'NPTEL'}
        >
          <rect x="3" y="4" width="18" height="16" rx="2" fill="#B91C1C" />
          <path d="M7 16V8L12 16V8M17 8V16" stroke="#FFFFFF" strokeWidth="1.75" strokeLinecap="round" />
        </svg>
      );

    case 'swayam':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'SWAYAM'}
        >
          <rect x="3" y="4" width="18" height="16" rx="2" fill="#D97706" />
          <circle cx="12" cy="12" r="5" stroke="#FFFFFF" strokeWidth="1.5" strokeDasharray="2 2" />
          <circle cx="12" cy="12" r="2" fill="#FFFFFF" />
        </svg>
      );

    case 'mathworks':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'MATLAB'}
        >
          <rect x="3" y="3" width="18" height="18" rx="3" fill="#E16737" fillOpacity="0.15" stroke="#E16737" strokeWidth="1.5" />
          <path
            d="M5 16C8 16 9 8 12 8C15 8 16 16 19 16"
            stroke="#E16737"
            strokeWidth="2"
            strokeLinecap="round"
          />
        </svg>
      );

    case 'stackoverflow':
      return (
        <svg
          width={size}
          height={size}
          viewBox="0 0 24 24"
          fill="none"
          className={className}
          aria-label={ariaLabel || 'Stack Overflow'}
        >
          <path d="M4 15V20H20V15" stroke="#6A737C" strokeWidth="2" />
          <path d="M8 17H16" stroke="#F48024" strokeWidth="2" strokeLinecap="round" />
          <path d="M8.5 13.5L16 15" stroke="#F48024" strokeWidth="2" strokeLinecap="round" />
          <path d="M10 10L16.5 13.5" stroke="#F48024" strokeWidth="2" strokeLinecap="round" />
        </svg>
      );

    case 'generic':
    default:
      return (
        <Globe
          className={className}
          size={size}
          style={brandColor ? { color: brandColor } : undefined}
          aria-label={ariaLabel || 'Web Link'}
        />
      );
  }
};
