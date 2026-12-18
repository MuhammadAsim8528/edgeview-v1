import React from 'react';
import { Menu } from 'lucide-react';

interface HeaderProps {
  sidebarOpen: boolean;
  onToggleSidebar: () => void;
  selectedFileName?: string;
}

export const Header: React.FC<HeaderProps> = ({
  sidebarOpen,
  onToggleSidebar,
  selectedFileName,
}) => {
  return (
    <header className="h-16 bg-[#141414] border-b border-[#262626] flex items-center justify-between px-3 sm:px-6 shrink-0 select-none text-white">
      <div className="flex items-center gap-2 sm:gap-4 flex-1 min-w-0">
        <button
          onClick={onToggleSidebar}
          id="toggle-sidebar-btn"
          aria-expanded={sidebarOpen}
          aria-controls="edgeview-sidebar"
          className="shrink-0 p-1.5 rounded-lg text-gray-400 hover:text-white hover:bg-[#262626] transition-colors focus:outline-none"
          title="Toggle Sidebar"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex items-center gap-2 flex-1 min-w-0">
          <div className="w-7 h-7 shrink-0 bg-[#10b981] rounded text-white flex items-center justify-center font-bold text-sm shadow-xs">
            E
          </div>
          <h2 className="text-sm font-medium text-gray-400 min-w-0 truncate" title={selectedFileName || 'No file selected'}>
            EdgeView /{' '}
            <span className="text-white font-semibold">
              {selectedFileName || 'No file selected'}
            </span>
          </h2>
        </div>
      </div>
      <div aria-hidden="true" />
    </header>
  );
};

