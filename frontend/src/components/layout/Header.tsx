import React from 'react';

interface HeaderProps {
  title?: string;
  user?: {
    name: string;
    email: string;
  };
  onLogout?: () => void;
  className?: string;
}

export const Header: React.FC<HeaderProps> = ({
  title = 'aiSearch',
  user,
  onLogout,
  className = '',
}) => {
  return (
    <header className={`h-16 border-b border-[#222] bg-[#0a0a0a] px-6 flex items-center justify-between font-mono ${className}`}>
      <div className="flex items-center gap-3">
        <div className="w-8 h-8 rounded-lg bg-[#141414] border border-[#27272a] flex items-center justify-center">
          <span className="text-[#e4e4e7] font-bold text-sm">{'>_'}</span>
        </div>
        <h1 className="text-white font-bold tracking-tight text-lg">{title}</h1>
      </div>
      {user && (
        <div className="flex items-center gap-4">
          <div className="text-right hidden sm:block">
            <p className="text-xs font-bold text-white">{user.name}</p>
            <p className="text-[11px] text-[#71717a]">{user.email}</p>
          </div>
          {onLogout && (
            <button
              onClick={onLogout}
              className="px-3 py-1.5 rounded-lg bg-[#141414] border border-[#27272a] text-xs text-[#a1a1aa] hover:text-white hover:border-[#e4e4e7]/40 transition-all cursor-pointer"
            >
              Sign out
            </button>
          )}
        </div>
      )}
    </header>
  );
};
