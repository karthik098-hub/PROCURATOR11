import React from 'react';

export interface BlocIconProps extends React.SVGProps<SVGSVGElement> {
  size?: number | string;
  strokeWidth?: number;
}

/**
 * Clean connected-nodes icon representing Bloc (2D diagrams + 3D spatial graph),
 * styled to match Lucide icon proportions and stroke weight.
 */
export const BlocIcon: React.FC<BlocIconProps> = ({
  size = 18,
  strokeWidth = 2,
  className = '',
  ...rest
}) => (
  <svg
    xmlns="http://www.w3.org/2000/svg"
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth={strokeWidth}
    strokeLinecap="round"
    strokeLinejoin="round"
    className={className}
    aria-hidden="true"
    {...rest}
  >
    <circle cx="5.5" cy="6.5" r="2.5" />
    <circle cx="18.5" cy="6.5" r="2.5" />
    <circle cx="12" cy="17.5" r="2.75" />
    <line x1="8" y1="6.5" x2="16" y2="6.5" />
    <line x1="7" y1="8.7" x2="10.6" y2="15.1" />
    <line x1="17" y1="8.7" x2="13.4" y2="15.1" />
  </svg>
);

export default BlocIcon;
