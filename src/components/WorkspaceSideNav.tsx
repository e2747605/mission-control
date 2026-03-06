'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import clsx from 'clsx';
import { formatDistanceToNow } from 'date-fns';
import {
  Activity,
  AlarmClock,
  Bell,
  CheckCircle2,
  ChevronDown,
  ChevronsLeft,
  ChevronsRight,
  Home,
  LayoutDashboard,
  Settings,
  Sparkles,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { useMissionControl } from '@/lib/store';

type WorkspaceItem = {
  id: string;
  name: string;
  slug: string;
  icon?: string;
};

type NavItemConfig = {
  label: string;
  section?: string;
  href?: string;
  icon: LucideIcon;
};

type NavGroupConfig = {
  label: string;
  items: NavItemConfig[];
};

interface WorkspaceSideNavProps {
  slug: string;
  workspaceName: string;
  collapsed: boolean;
  onToggle: () => void;
}

const NAV_GROUPS: NavGroupConfig[] = [
  {
    label: 'Navigate',
    items: [
      { label: 'Dashboard', section: 'dashboard', icon: LayoutDashboard },
    ],
  },
  {
    label: 'Operations',
    items: [
      { label: 'Live Feed', section: 'live-feed', icon: Activity },
      { label: 'Cron Jobs', section: 'cron', icon: AlarmClock },
      { label: 'Spawn', section: 'spawn', icon: Sparkles },
    ],
  },
  {
    label: 'Team',
    items: [
      { label: 'Agents', section: 'agents', icon: Users },
      { label: 'Approvals', section: 'approvals', icon: CheckCircle2 },
      { label: 'Organization', section: 'organization', icon: Settings },
    ],
  },
];

const FLATTENED_NAV_ITEMS = NAV_GROUPS.flatMap((group) => group.items);

export function WorkspaceSideNav({
  slug,
  workspaceName,
  collapsed,
  onToggle,
}: WorkspaceSideNavProps) {
  const pathname = usePathname();
  const { events } = useMissionControl();
  const currentSection = pathname.startsWith(`/workspace/${slug}/`)
    ? pathname.replace(`/workspace/${slug}/`, '') || 'dashboard'
    : 'dashboard';

  const [workspaceMenuOpen, setWorkspaceMenuOpen] = useState(false);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [workspaces, setWorkspaces] = useState<WorkspaceItem[]>([]);
  const [lastReadAt, setLastReadAt] = useState<string | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const notificationsRef = useRef<HTMLDivElement | null>(null);

  const notificationStorageKey = `mc-notifications-read:${slug}`;
  const unreadCount = events.filter((event) => {
    if (!lastReadAt) return true;
    return new Date(event.created_at).getTime() > new Date(lastReadAt).getTime();
  }).length;

  useEffect(() => {
    const loadWorkspaces = async () => {
      try {
        const res = await fetch('/api/workspaces?stats=true');
        if (!res.ok) return;
        const data = await res.json();
        setWorkspaces(data || []);
      } catch {
        setWorkspaces([]);
      }
    };

    loadWorkspaces();
  }, []);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (!menuRef.current?.contains(target)) {
        setWorkspaceMenuOpen(false);
      }
      if (!notificationsRef.current?.contains(target)) {
        setNotificationsOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setLastReadAt(window.localStorage.getItem(notificationStorageKey));
  }, [notificationStorageKey]);

  const markNotificationsRead = () => {
    const latestCreatedAt = events[0]?.created_at;
    if (!latestCreatedAt || typeof window === 'undefined') {
      return;
    }

    window.localStorage.setItem(notificationStorageKey, latestCreatedAt);
    setLastReadAt(latestCreatedAt);
  };

  return (
    <aside
      className={clsx(
        'sticky top-0 flex h-screen shrink-0 flex-col overflow-hidden border-r border-[rgba(17,24,39,0.07)] bg-mc-sidebar transition-all duration-150',
        collapsed ? 'w-[78px] min-w-[78px] items-center px-2 py-3' : 'w-[248px] min-w-[248px] px-3 py-3'
      )}
    >
      <div ref={menuRef} className={clsx('relative', collapsed ? 'w-full' : 'px-1')}>
        <WorkspaceSwitcher
          collapsed={collapsed}
          workspaceName={workspaceName}
          menuOpen={workspaceMenuOpen}
          onToggle={() => setWorkspaceMenuOpen((open) => !open)}
        />

        {workspaceMenuOpen ? (
          <div
            className={clsx(
              'absolute z-30 mt-2 overflow-hidden rounded-[16px] border border-[rgba(17,24,39,0.08)] bg-white shadow-[var(--mc-shadow-soft)]',
              collapsed ? 'left-full top-0 ml-3 min-w-[220px]' : 'left-0 right-0'
            )}
          >
            {workspaces.length > 0 ? (
              workspaces.map((workspace) => (
                <Link
                  key={workspace.id}
                  href={`/workspace/${workspace.slug}/dashboard`}
                  onClick={() => setWorkspaceMenuOpen(false)}
                  className="flex items-center gap-3 border-b border-mc-divider px-3 py-3 text-[13px] text-mc-text transition hover:bg-mc-bg last:border-b-0"
                >
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-mc-border bg-mc-bg text-sm">
                    {workspace.icon || workspace.name.slice(0, 1)}
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-medium">{workspace.name}</p>
                    <p className="truncate text-[12px] text-mc-text-muted">/{workspace.slug}</p>
                  </div>
                </Link>
              ))
            ) : (
              <div className="px-3 py-3 text-[13px] text-mc-text-muted">No workspaces available.</div>
            )}
          </div>
        ) : null}
      </div>

      <div className={clsx('mt-2 flex-1', collapsed ? 'w-full' : '')}>
        {collapsed ? (
          <div className="flex w-full flex-col items-center gap-1.5">
            {FLATTENED_NAV_ITEMS.map((item) => (
              <NavItem
                key={item.label}
                item={item}
                slug={slug}
                collapsed
                active={isActiveItem(item, pathname, currentSection)}
              />
            ))}
          </div>
        ) : (
          <div className="space-y-0 px-1">
            {NAV_GROUPS.flatMap((group) => group.items).map((item) => (
              <NavItem
                key={item.label}
                item={item}
                slug={slug}
                collapsed={false}
                active={isActiveItem(item, pathname, currentSection)}
              />
            ))}
          </div>
        )}
      </div>

      <div className={clsx('mt-2 border-t border-[rgba(17,24,39,0.07)] pt-2', collapsed ? 'w-full' : '')}>
        <div className={clsx('flex items-center gap-1.5', collapsed ? 'flex-col gap-1.5' : 'w-full')}>
          <div ref={notificationsRef} className={clsx('relative', collapsed ? '' : 'mr-auto')}>
            <SidebarAction
              collapsed={collapsed}
              icon={Bell}
              label="Notifications"
              badge={unreadCount > 0 ? String(unreadCount) : undefined}
              textLabel={false}
              onClick={() => {
                setNotificationsOpen((open) => {
                  const next = !open;
                  if (next) {
                    markNotificationsRead();
                  }
                  return next;
                });
              }}
            />
            {notificationsOpen ? (
              <div
                className={clsx(
                  'absolute z-30 overflow-hidden rounded-[16px] border border-[rgba(17,24,39,0.08)] bg-white shadow-[var(--mc-shadow-soft)]',
                  collapsed ? 'bottom-0 left-full ml-3 w-[280px]' : 'bottom-full left-0 mb-3 w-[300px]'
                )}
              >
                <div className="border-b border-mc-divider px-3 py-2.5">
                  <p className="text-[12px] font-semibold text-mc-text">Notifications</p>
                </div>
                <div className="max-h-[320px] overflow-y-auto">
                  {events.length > 0 ? (
                    events.slice(0, 8).map((event) => (
                      <div key={event.id} className="border-b border-mc-divider px-3 py-3 last:border-b-0">
                        <p className="line-clamp-2 text-[12px] font-medium text-mc-text">{event.message}</p>
                        <p className="mt-1 text-[11px] text-mc-text-muted">
                          {formatDistanceToNow(new Date(event.created_at), { addSuffix: true })}
                        </p>
                      </div>
                    ))
                  ) : (
                    <div className="px-3 py-4 text-[12px] text-mc-text-muted">No notifications yet.</div>
                  )}
                </div>
              </div>
            ) : null}
          </div>

          <SidebarAction
            collapsed={collapsed}
            icon={collapsed ? ChevronsRight : ChevronsLeft}
            label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            onClick={onToggle}
            textLabel={false}
            className={!collapsed ? 'ml-auto' : undefined}
          />
        </div>
      </div>
    </aside>
  );
}

function WorkspaceSwitcher({
  collapsed,
  workspaceName,
  menuOpen,
  onToggle,
}: {
  collapsed: boolean;
  workspaceName: string;
  menuOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className={clsx(
        'group relative flex items-center text-left text-mc-text transition',
        collapsed
          ? 'mx-auto h-12 w-12 justify-center rounded-[16px] border border-[rgba(17,24,39,0.12)] bg-white/20 hover:bg-white/35'
          : 'w-full gap-2 px-0 py-0.5 hover:text-mc-text'
      )}
    >
      <div className="flex min-w-0 items-center gap-2">
        <span
          className={clsx(
            'flex items-center justify-center text-mc-text',
            collapsed ? 'h-[34px] w-[34px] rounded-[14px]' : 'h-[18px] w-[18px]'
          )}
        >
          <Home className={clsx(collapsed ? 'h-[18px] w-[18px] stroke-[1.6]' : 'h-[16px] w-[16px] stroke-[1.6]')} />
        </span>
        {!collapsed ? (
          <div className="min-w-0">
            <p className="truncate text-[12px] font-semibold tracking-[-0.02em] text-mc-text">{workspaceName}</p>
          </div>
        ) : null}
        {!collapsed ? (
          <ChevronDown
            className={clsx('h-[16px] w-[16px] shrink-0 text-mc-text transition', menuOpen && 'rotate-180')}
          />
        ) : null}
      </div>
      {collapsed ? <Tooltip label={workspaceName} /> : null}
    </button>
  );
}

function NavItem({
  item,
  slug,
  collapsed,
  active,
}: {
  item: NavItemConfig;
  slug: string;
  collapsed: boolean;
  active: boolean;
}) {
  const href = item.href ?? `/workspace/${slug}/${item.section}`;
  const Icon = item.icon;

  return (
    <Link
      href={href}
      className={clsx(
        'group relative flex items-center transition',
        collapsed ? 'justify-center' : 'px-2 py-0.5',
        active ? 'text-mc-text' : 'text-mc-text-secondary hover:text-mc-text'
      )}
      aria-current={active ? 'page' : undefined}
    >
      {active && !collapsed ? <span className="absolute left-[8px] top-[5px] bottom-[5px] w-px rounded-full bg-[#a796ef]" /> : null}
      <span
        className={clsx(
          'relative flex min-w-0 items-center transition',
          collapsed
            ? 'h-[44px] w-[44px] justify-center rounded-[14px]'
            : 'w-full gap-2 rounded-[12px] px-3 py-2',
          collapsed && active ? 'bg-[#d2c7f5]' : '',
          collapsed && !active ? 'hover:bg-white/30' : '',
          !collapsed && active ? 'bg-[#d2c7f5]/92 shadow-[inset_0_1px_0_rgba(255,255,255,0.2)]' : ''
        )}
      >
        <span className={clsx('flex shrink-0 items-center justify-center', !collapsed ? 'h-[20px] w-[20px]' : '')}>
          <Icon className="h-[16px] w-[16px] stroke-[1.5]" />
        </span>
        {!collapsed ? (
          <span
            className={clsx(
              'block truncate text-[12px] leading-none tracking-[-0.01em]',
              active ? 'font-semibold text-mc-text' : 'font-medium text-mc-text-secondary'
            )}
          >
            {item.label}
          </span>
        ) : null}
      </span>
      {collapsed ? <Tooltip label={item.label} /> : null}
    </Link>
  );
}

function SidebarAction({
  collapsed,
  icon: Icon,
  label,
  badge,
  onClick,
  textLabel = true,
  className,
}: {
  collapsed: boolean;
  icon: LucideIcon;
  label: string;
  badge?: string;
  onClick?: () => void | Promise<void>;
  textLabel?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={clsx(
        'group relative flex items-center rounded-[12px] border border-transparent text-mc-text-secondary transition hover:bg-white/25 hover:text-mc-text',
        collapsed || !textLabel ? 'mx-auto h-11 w-11 justify-center' : 'h-9 px-3',
        className
      )}
      title={collapsed || !textLabel ? label : undefined}
    >
      <Icon className="h-[18px] w-[18px]" />
      {badge ? (
        <span className="absolute right-1 top-1 inline-flex min-w-[18px] items-center justify-center rounded-full bg-[#111827] px-1.5 py-0.5 text-[10px] font-semibold text-white">
          {badge}
        </span>
      ) : null}
      {!collapsed && textLabel ? <span className="ml-2 text-[13px] font-medium">{label}</span> : null}
      {collapsed || !textLabel ? <Tooltip label={label} /> : null}
    </button>
  );
}

function Tooltip({ label }: { label: string }) {
  return (
    <span className="pointer-events-none absolute left-full top-1/2 z-20 ml-3 hidden min-w-max -translate-y-1/2 rounded-[12px] border border-[rgba(17,24,39,0.08)] bg-white px-3 py-2 text-[12px] text-mc-text shadow-[var(--mc-shadow-soft)] group-hover:flex">
      {label}
    </span>
  );
}

function isActiveItem(item: NavItemConfig, pathname: string, currentSection: string) {
  if (item.href) return pathname === item.href;
  return currentSection === item.section;
}
