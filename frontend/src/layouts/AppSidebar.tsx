import { useCallback, useMemo, useState } from 'react';
import type { ComponentType, CSSProperties, ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { useTranslation } from 'react-i18next';
import { Drawer, Dropdown, Layout, Menu, Select } from 'antd';
import type { MenuProps } from 'antd';
import {
  ApartmentOutlined,
  CloseOutlined,
  CloudServerOutlined,
  ClusterOutlined,
  CodeOutlined,
  DatabaseOutlined,
  DesktopOutlined,
  DiscordOutlined,
  GithubOutlined,
  GlobalOutlined,
  LogoutOutlined,
  MailOutlined,
  MenuOutlined,
  MoonFilled,
  MoonOutlined,
  PushpinFilled,
  PushpinOutlined,
  ReadOutlined,
  SafetyOutlined,
  SettingOutlined,
  SunOutlined,
  TelegramFilled,
  WechatOutlined,
} from '@ant-design/icons';

import { endPanelSession } from '@/api/inboundInvalidation';
import { HttpUtil, LanguageManager } from '@/utils';
import { formatPanelVersion } from '@/lib/panel-version';
import { pauseAnimationsUntilLeave, themeModeKey, useTheme } from '@/hooks/useTheme';
import type { ThemeMode } from '@/hooks/useTheme';
import { useMediaQuery } from '@/hooks/useMediaQuery';
import { useAllSettings } from '@/api/queries/useAllSettings';
import { useCommandPalette } from '@/components/command-palette/useCommandPalette';
import { PANEL_ROUTES, PANEL_TITLE_KEYS } from '@/routes/panelRoutes';
import ShellHeader from './ShellHeader';
import './AppSidebar.css';

const DOCS_URL = 'https://docs.sanaei.dev/';
const REPO_URL = 'https://github.com/MHSanaei/3x-ui';
const LOGOUT_KEY = '__logout__';
const RAIL_WIDTH = 72;
const SIDER_WIDTH = 232;
const SIDEBAR_COLLAPSED_KEY = 'sidebar-collapsed';
const SIDEBAR_PINNED_KEY = 'sidebar-pinned';
const MOBILE_QUERY_PX = 767;
const TAB_PATHS = ['/', '/inbounds', '/clients', '/nodes'];
const MORE_PATHS = [
  '/settings',
  '/groups',
  '/hosts',
  '/outbound',
  '/routing',
  '/xray',
  '/api-docs',
  '/sponsors',
];

function BrandMark() {
  return <span className="brand-mark" aria-hidden />;
}

function themeIcon(mode: ThemeMode, isDark: boolean, isUltra: boolean): ReactNode {
  if (mode === 'system') return <DesktopOutlined aria-hidden />;
  if (!isDark) return <SunOutlined aria-hidden />;
  return isUltra ? <MoonFilled aria-hidden /> : <MoonOutlined aria-hidden />;
}

function readSidebarCollapsed() {
  try {
    const stored = localStorage.getItem(SIDEBAR_COLLAPSED_KEY);
    if (stored === 'true') return true;
    if (stored === 'false') return false;
    const legacy = localStorage.getItem(SIDEBAR_PINNED_KEY);
    if (legacy === 'true') return false;
    if (legacy === 'false') return true;
  } catch {}
  return false;
}

function saveSidebarCollapsed(collapsed: boolean) {
  try {
    localStorage.setItem(SIDEBAR_COLLAPSED_KEY, String(collapsed));
  } catch {}
}

export default function AppSidebar() {
  const { t } = useTranslation();
  const { mode, isDark, isUltra, cycleTheme: advanceTheme } = useTheme();
  const { open: openCommandPalette } = useCommandPalette();
  const navigate = useNavigate();
  const { pathname, hash } = useLocation();
  const { isMobile } = useMediaQuery(MOBILE_QUERY_PX);
  const { allSetting } = useAllSettings();
  const showSubFormats = !!(allSetting.subJsonEnable || allSetting.subClashEnable);
  const showSubBalancers = !!allSetting.subJsonEnable;

  const [collapsed, setCollapsed] = useState(readSidebarCollapsed);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [language, setLanguage] = useState(() => LanguageManager.getLanguage());

  const railStyle = useMemo(
    () => ({ '--sider-rail': `${collapsed ? RAIL_WIDTH : SIDER_WIDTH}px` }) as CSSProperties,
    [collapsed],
  );
  const currentTheme: 'light' | 'dark' = isDark ? 'dark' : 'light';
  const panelVersion = window.X_UI_CUR_VER || '';

  const toggleCollapsed = useCallback(() => {
    setCollapsed((previous) => {
      const next = !previous;
      saveSidebarCollapsed(next);
      return next;
    });
  }, []);

  const settingsChildren = useMemo<NonNullable<MenuProps['items']>>(() => {
    const children: NonNullable<MenuProps['items']> = [
      {
        key: '/settings#general',
        icon: <SettingOutlined aria-hidden />,
        label: t('pages.settings.panelSettings'),
      },
      {
        key: '/settings#security',
        icon: <SafetyOutlined aria-hidden />,
        label: t('pages.settings.securitySettings'),
      },
      {
        key: '/settings#telegram',
        icon: <TelegramFilled aria-hidden />,
        label: t('pages.settings.TGBotSettings'),
      },
      {
        key: '/settings#email',
        icon: <MailOutlined aria-hidden />,
        label: t('pages.settings.emailSettings'),
      },
      {
        key: '/settings#discord',
        icon: <DiscordOutlined aria-hidden />,
        label: t('pages.settings.discordSettings'),
      },
      {
        key: '/settings#wechat',
        icon: <WechatOutlined aria-hidden />,
        label: t('pages.settings.wechatSettings'),
      },
      {
        key: '/settings#subscription',
        icon: <CloudServerOutlined aria-hidden />,
        label: t('pages.settings.subSettings'),
      },
    ];
    if (showSubFormats) {
      children.push({
        key: '/settings#subscription-formats',
        icon: <CodeOutlined aria-hidden />,
        label: t('menu.subFormats'),
      });
    }
    if (showSubBalancers) {
      children.push({
        key: '/settings#subscription-balancers',
        icon: <ApartmentOutlined aria-hidden />,
        label: t('pages.settings.subBalancers.menu'),
      });
    }
    children.push({
      key: '/settings#backup',
      icon: <DatabaseOutlined aria-hidden />,
      label: t('pages.settings.backupSettings'),
    });
    return children;
  }, [t, showSubFormats, showSubBalancers]);

  const xrayChildren = useMemo<NonNullable<MenuProps['items']>>(
    () => [
      {
        key: '/xray#basic',
        icon: <SettingOutlined aria-hidden />,
        label: t('pages.xray.basicTemplate'),
      },
      {
        key: '/xray#balancer',
        icon: <ClusterOutlined aria-hidden />,
        label: t('pages.xray.Balancers'),
      },
      { key: '/xray#dns', icon: <DatabaseOutlined aria-hidden />, label: 'DNS' },
      {
        key: '/xray#advanced',
        icon: <CodeOutlined aria-hidden />,
        label: t('pages.xray.advancedTemplate'),
      },
    ],
    [t],
  );

  const settingsActive = pathname === '/settings';
  const xrayActive = pathname === '/xray';
  const selectedKey = settingsActive
    ? `/settings${hash || '#general'}`
    : xrayActive
      ? `/xray${hash || '#basic'}`
      : pathname === ''
        ? '/'
        : pathname;

  const openSubmenu = settingsActive ? '/settings' : xrayActive ? '/xray' : null;
  const [openKeys, setOpenKeys] = useState<string[]>(() => (openSubmenu ? [openSubmenu] : []));
  const effectiveOpenKeys =
    openSubmenu && !openKeys.includes(openSubmenu) ? [...openKeys, openSubmenu] : openKeys;

  const pageTitle = t(PANEL_TITLE_KEYS[pathname] || PANEL_TITLE_KEYS['/']);

  const navItems = useMemo(
    () =>
      PANEL_ROUTES.map((route) => ({
        key: route.path,
        icon: route.icon,
        title: t(route.titleKey),
      })),
    [t],
  );

  const toMenuItems = useCallback(
    (items: { key: string; icon: ComponentType; title: string }[]): MenuProps['items'] =>
      items.map((item) => {
        const Icon = item.icon;
        if (item.key === '/settings') {
          return {
            key: item.key,
            icon: <Icon aria-hidden />,
            label: item.title,
            children: settingsChildren,
          };
        }
        if (item.key === '/xray') {
          return {
            key: item.key,
            icon: <Icon aria-hidden />,
            label: item.title,
            children: xrayChildren,
          };
        }
        return { key: item.key, icon: <Icon aria-hidden />, label: item.title };
      }),
    [settingsChildren, xrayChildren],
  );

  const menuItems = useMemo(() => toMenuItems(navItems), [navItems, toMenuItems]);
  const tabRoutes = useMemo(
    () => PANEL_ROUTES.filter((route) => TAB_PATHS.includes(route.path)),
    [],
  );
  const moreRoutes = useMemo(
    () => PANEL_ROUTES.filter((route) => MORE_PATHS.includes(route.path)),
    [],
  );

  const languageOptions = useMemo(
    () =>
      LanguageManager.supportedLanguages.map((item) => ({
        value: item.value,
        label: `${item.icon} ${item.name}`,
      })),
    [],
  );
  const languageMenu = useMemo<MenuProps>(
    () => ({
      items: languageOptions.map((option) => ({ key: option.value, label: option.label })),
      selectable: true,
      selectedKeys: [language],
      onClick: ({ key }) => {
        setLanguage(key);
        LanguageManager.setLanguage(key);
      },
    }),
    [languageOptions, language],
  );
  const currentLanguage = LanguageManager.supportedLanguages.find(
    (item) => item.value === language,
  );
  const languageLabel = `${t('pages.settings.language')}: ${currentLanguage?.name ?? language}`;

  const openLink = useCallback(
    async (key: string) => {
      if (key === LOGOUT_KEY) {
        endPanelSession();
        await HttpUtil.post('/logout');
        window.location.href = window.X_UI_BASE_PATH || '/';
        return;
      }
      navigate(key);
    },
    [navigate],
  );

  const onMenuClick = useCallback<NonNullable<MenuProps['onClick']>>(
    ({ key }) => {
      openLink(String(key));
    },
    [openLink],
  );

  const cycleTheme = useCallback(
    (id: string) => {
      pauseAnimationsUntilLeave(id);
      advanceTheme();
    },
    [advanceTheme],
  );

  const themeLabel = `${t('menu.theme')}: ${t(themeModeKey(mode, isUltra))}`;

  const isRouteActive = (path: string) =>
    path === '/' ? pathname === '/' || pathname === '' : pathname === path;

  const closeDrawer = useCallback(() => setDrawerOpen(false), []);
  const go = (path: string) => {
    closeDrawer();
    navigate(path);
  };

  return (
    <div className="ant-sidebar" style={railStyle}>
      <ShellHeader
        title={pageTitle}
        isMobile={isMobile}
        onOpenSearch={openCommandPalette}
        onOpenMore={() => setDrawerOpen(true)}
      />

      <Layout.Sider
        theme={currentTheme}
        width={SIDER_WIDTH}
        collapsedWidth={RAIL_WIDTH}
        collapsed={collapsed}
      >
        <div className="sider-brand">
          <BrandMark />
          {!collapsed && (
            <>
              <span className="brand-wordmark">xpanel</span>
              {panelVersion && (
                <span className="brand-version" title={panelVersion}>
                  {formatPanelVersion(panelVersion)}
                </span>
              )}
            </>
          )}
        </div>
        <Menu
          theme={currentTheme}
          mode="inline"
          inlineCollapsed={collapsed}
          inlineIndent={14}
          selectedKeys={[selectedKey]}
          openKeys={collapsed ? undefined : effectiveOpenKeys}
          onOpenChange={(keys) => setOpenKeys(keys as string[])}
          className="sider-nav"
          items={menuItems}
          onClick={onMenuClick}
        />
        <div className="sider-footer">
          <div className="sider-footer-actions">
            <button
              type="button"
              className="sider-action sider-pin"
              aria-label={t(collapsed ? 'menu.pinSidebar' : 'menu.unpinSidebar')}
              title={t(collapsed ? 'menu.pinSidebar' : 'menu.unpinSidebar')}
              aria-expanded={!collapsed}
              onClick={toggleCollapsed}
            >
              {collapsed ? <PushpinOutlined aria-hidden /> : <PushpinFilled aria-hidden />}
            </button>
            <button
              id="theme-cycle"
              type="button"
              className="sider-action sidebar-theme-cycle"
              aria-label={themeLabel}
              title={themeLabel}
              onClick={() => cycleTheme('theme-cycle')}
            >
              {themeIcon(mode, isDark, isUltra)}
            </button>
            <Dropdown menu={languageMenu} trigger={['click']} placement="top">
              <button
                type="button"
                className="sider-action"
                aria-label={languageLabel}
                title={languageLabel}
              >
                <GlobalOutlined aria-hidden />
              </button>
            </Dropdown>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="sider-action"
              aria-label="GitHub"
              title="GitHub"
            >
              <GithubOutlined aria-hidden />
            </a>
            <a
              href={DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="sider-action"
              aria-label={t('menu.docs')}
              title={t('menu.docs')}
            >
              <ReadOutlined aria-hidden />
            </a>
            <button
              type="button"
              className="sider-action sider-action-danger"
              aria-label={t('logout')}
              title={t('logout')}
              onClick={() => openLink(LOGOUT_KEY)}
            >
              <LogoutOutlined aria-hidden />
            </button>
          </div>
        </div>
      </Layout.Sider>

      {isMobile && (
        <nav className="mobile-tabbar">
          {tabRoutes.map((route) => {
            const Icon = route.icon;
            const active = isRouteActive(route.path);
            return (
              <button
                key={route.path}
                type="button"
                className={`mobile-tab${active ? ' is-active' : ''}`}
                aria-current={active ? 'page' : undefined}
                onClick={() => go(route.path)}
              >
                <Icon aria-hidden />
                <span>{t(route.titleKey)}</span>
              </button>
            );
          })}
          <button
            type="button"
            className={`mobile-tab${drawerOpen ? ' is-active' : ''}`}
            aria-label={t('menu.openMenu')}
            onClick={() => setDrawerOpen(true)}
          >
            <MenuOutlined aria-hidden />
            <span>{t('more')}</span>
          </button>
        </nav>
      )}

      <Drawer
        placement="left"
        closable={false}
        open={drawerOpen}
        size="min(86vw, 340px)"
        styles={{
          body: { padding: 0, display: 'flex', flexDirection: 'column', height: '100%' },
          header: { display: 'none' },
        }}
        onClose={closeDrawer}
      >
        <div className="drawer-head">
          <div className="drawer-brand">
            <BrandMark />
            <span className="brand-wordmark">xpanel</span>
          </div>
          <button
            type="button"
            className="drawer-close"
            aria-label={t('close')}
            onClick={closeDrawer}
          >
            <CloseOutlined aria-hidden />
          </button>
        </div>
        <div className="drawer-scroll">
          <div className="more-drawer-label">{t('more')}</div>
          <nav className="more-drawer-list">
            {moreRoutes.map((route) => {
              const Icon = route.icon;
              const active = isRouteActive(route.path);
              return (
                <button
                  key={route.path}
                  type="button"
                  className={`more-drawer-item${active ? ' is-active' : ''}`}
                  aria-current={active ? 'page' : undefined}
                  onClick={() => go(route.path)}
                >
                  <Icon aria-hidden />
                  <span>{t(route.titleKey)}</span>
                </button>
              );
            })}
          </nav>
          <div className="more-drawer-section">
            <div className="more-drawer-row">
              <GlobalOutlined aria-hidden className="more-row-icon" />
              <span className="more-row-text">{t('pages.settings.language')}</span>
              <Select
                size="small"
                value={language}
                options={languageOptions}
                popupMatchSelectWidth={false}
                onChange={(value) => {
                  setLanguage(value);
                  LanguageManager.setLanguage(value);
                }}
                className="more-language-select"
                aria-label={t('pages.settings.language')}
              />
            </div>
            <button
              type="button"
              className="more-drawer-row"
              onClick={() => cycleTheme('theme-cycle-drawer')}
            >
              <span className="more-row-icon">{themeIcon(mode, isDark, isUltra)}</span>
              <span className="more-row-text">{themeLabel}</span>
            </button>
            <a
              href={DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="more-drawer-row"
            >
              <ReadOutlined aria-hidden className="more-row-icon" />
              <span className="more-row-text">{t('menu.docs')}</span>
            </a>
            <button
              type="button"
              className="more-drawer-row is-danger"
              onClick={() => openLink(LOGOUT_KEY)}
            >
              <LogoutOutlined aria-hidden className="more-row-icon" />
              <span className="more-row-text">{t('logout')}</span>
            </button>
          </div>
        </div>
        <div className="drawer-foot">
          <span className="drawer-version">{formatPanelVersion(panelVersion)}</span>
        </div>
      </Drawer>
    </div>
  );
}
