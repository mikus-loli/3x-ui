import { useTranslation } from 'react-i18next';
import { MenuOutlined, SearchOutlined } from '@ant-design/icons';

interface ShellHeaderProps {
  title: string;
  isMobile: boolean;
  onOpenSearch: () => void;
  onOpenMore: () => void;
}

// The palette listens for Ctrl as well as Cmd, so the chip must not show a Mac
// glyph to the Linux and Windows operators who are most of this panel's.
const SHORTCUT_MODIFIER = /Mac|iPhone|iPad|iPod/.test(navigator.userAgent) ? '⌘' : 'Ctrl';

export default function ShellHeader({
  title,
  isMobile,
  onOpenSearch,
  onOpenMore,
}: ShellHeaderProps) {
  const { t } = useTranslation();

  return (
    <header className="shell-header">
      <div className="shell-header-crumbs">
        <span className="shell-header-brand">xpanel</span>
        <span className="shell-header-sep" aria-hidden>
          /
        </span>
        <span className="shell-header-title" title={title}>
          {title}
        </span>
      </div>
      <div className="shell-header-actions">
        <button
          type="button"
          className="sidebar-command-trigger"
          onClick={onOpenSearch}
          aria-label={t('commandPalette.title') || 'Command Palette (Ctrl + K)'}
        >
          <span className="sidebar-command-left">
            <SearchOutlined aria-hidden className="sidebar-command-icon" />
            <span className="sidebar-command-text">
              {t('commandPalette.search') || 'Search...'}
            </span>
          </span>
          <span className="sidebar-command-kbd" aria-hidden>
            <span className="kbd-cmd">{SHORTCUT_MODIFIER}</span>
            <span className="kbd-key">K</span>
          </span>
        </button>
        {isMobile && (
          <button
            type="button"
            className="drawer-handle"
            onClick={onOpenMore}
            aria-label={t('menu.openMenu')}
            title={t('menu.openMenu')}
          >
            <MenuOutlined aria-hidden />
            <span className="drawer-handle-text">{t('more')}</span>
          </button>
        )}
      </div>
    </header>
  );
}
