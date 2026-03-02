'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ComponentType } from 'react';
import { Activity, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight, LayoutDashboard, Settings, Users } from 'lucide-react';

interface WorkspaceSideNavProps {
  slug: string;
  collapsed: boolean;
  onToggle: () => void;
}

type NavItem = {
  label: string;
  href: string;
  isActive: (pathname: string, slug: string) => boolean;
  icon: ComponentType<{ className?: string }>;
};

const NAV_GROUPS: { title: string; items: NavItem[] }[] = [
  {
    title: 'Navigation',
    items: [
      {
        label: 'Workspaces',
        href: '/',
        isActive: (pathname) => pathname === '/',
        icon: LayoutDashboard,
      },
      {
        label: 'Live Feed',
        href: '__workspace__/live-feed',
        isActive: (pathname, slug) => pathname === `/workspace/${slug}/live-feed`,
        icon: Activity,
      },
    ],
  },
  {
    title: 'Review',
    items: [
      {
        label: 'Approvals',
        href: '__workspace__/approvals',
        isActive: (pathname, slug) => pathname === `/workspace/${slug}/approvals`,
        icon: CheckCircle2,
      },
    ],
  },
  {
    title: 'Workspace',
    items: [
      {
        label: 'Agents',
        href: '__workspace__/agents',
        isActive: (pathname, slug) => pathname === `/workspace/${slug}/agents`,
        icon: Users,
      },
    ],
  },
];

export function WorkspaceSideNav({ slug, collapsed, onToggle }: WorkspaceSideNavProps) {
  const pathname = usePathname();
  const currentSection = pathname.startsWith(`/workspace/${slug}/`)
    ? pathname.replace(`/workspace/${slug}/`, '') || 'dashboard'
    : 'dashboard';
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) {
        setMenuOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  return (
    <aside
      className={`${collapsed ? 'w-[68px] min-w-[68px] px-2' : 'w-[208px] min-w-[208px] px-3'} flex flex-col border-r border-mc-border bg-mc-bg-secondary py-4 transition-all duration-200`}
    >
      <div className="flex-1 overflow-y-auto">
        {NAV_GROUPS.map((group) => (
          <div key={group.title} className="mb-5">
            {!collapsed && (
              <p className="mb-2 px-2 text-[10px] uppercase tracking-[0.12em] text-mc-text-secondary">
                {group.title}
              </p>
            )}
            <div className="space-y-1">
              {group.items.map((item) => {
                const href = item.href.startsWith('__workspace__/')
                  ? `/workspace/${slug}/${item.href.replace('__workspace__/', '')}`
                  : item.href;
                const isActive = item.isActive(pathname, slug);
                const Icon = item.icon;

                return (
                  <Link
                    key={`${group.title}-${item.label}`}
                    href={href}
                    className={`flex items-center ${collapsed ? 'justify-center' : 'gap-2'} rounded-md px-2 py-1.5 text-[12px] transition-colors ${
                      isActive
                        ? 'bg-blue-100 text-blue-700'
                        : 'text-mc-text-secondary hover:bg-mc-bg-tertiary hover:text-mc-text'
                    }`}
                    title={collapsed ? item.label : undefined}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {!collapsed && <span>{item.label}</span>}
                  </Link>
                );
              })}
            </div>
          </div>
        ))}
      </div>

      <div className={`${collapsed ? 'space-y-2' : 'flex items-center justify-between px-1'} mt-3 border-t border-mc-border pt-3`}>
        <div ref={menuRef} className="relative">
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-mc-border bg-mc-bg text-mc-text-secondary hover:text-mc-text"
            title="Menu"
          >
            <Settings className="h-3.5 w-3.5" />
          </button>

          {menuOpen && (
            <div className="absolute bottom-10 left-0 z-30 min-w-[172px] overflow-hidden rounded-lg border border-mc-border bg-mc-bg-secondary shadow-lg">
              <Link
                href={`/settings?workspace=${encodeURIComponent(slug)}&from=${encodeURIComponent(currentSection)}`}
                onClick={() => setMenuOpen(false)}
                className="block px-3 py-2 text-left text-[11px] text-mc-text-secondary hover:bg-mc-bg-tertiary hover:text-mc-text"
              >
                Configuracion
              </Link>
              <Link
                href={`/workspace/${slug}/organization`}
                onClick={() => setMenuOpen(false)}
                className="block border-t border-mc-border px-3 py-2 text-left text-[11px] text-mc-text-secondary hover:bg-mc-bg-tertiary hover:text-mc-text"
              >
                Organization
              </Link>
            </div>
          )}
        </div>

        {!collapsed && (
          <button
            type="button"
            onClick={onToggle}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-mc-border bg-mc-bg text-mc-text-secondary hover:text-mc-text"
            title="Collapse navigation"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
        )}

        {collapsed && (
          <button
            type="button"
            onClick={onToggle}
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-mc-border bg-mc-bg text-mc-text-secondary hover:text-mc-text"
            title="Expand navigation"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </aside>
  );
}
