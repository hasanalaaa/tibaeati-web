import { Link, useLocation } from 'wouter';
import { useT } from '@/app/i18n';
import { MODE_IDS } from '@/domain/modes';
import { Card, IconButton } from '@/ui';
import { BackupReminder } from './BackupReminder';
import { Dashboard } from './Dashboard';
import { FORMAT_SPEC, FormatGlyph } from './FormatGlyph';
import type { FormatId } from './FormatGlyph';

function GearIcon() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg
      aria-hidden="true"
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

function Tile({ href, format, title, subtitle, index, wide = false }: TileProps) {
  const t = useT();
  return (
    <li
      className={`rise ${wide ? 'col-span-full' : ''}`}
      style={{ animationDelay: `${60 + index * 45}ms` }}
    >
      <Link
        href={href}
        className="crop-marks focus-ring block h-full rounded-lg text-inherit no-underline"
      >
        <Card
          interactive
          className={`flex h-full gap-3 overflow-hidden p-0 ${wide ? 'flex-row items-end' : 'flex-col'}`}
        >
          <div
            className={`flex shrink-0 items-end bg-input px-3 pt-3 ${wide ? 'w-36 self-stretch sm:w-44' : ''}`}
          >
            <FormatGlyph format={format} />
          </div>
          <div className="flex flex-1 flex-col gap-1 px-4 pt-1 pb-4">
            <h3 className="text-base leading-snug font-extrabold">{title}</h3>
            <p className="text-xs font-semibold whitespace-nowrap text-accent">
              <bdi dir="ltr" className="font-mono tracking-tight">
                {FORMAT_SPEC[format]}
              </bdi>{' '}
              {t('home.unit.mm')}
            </p>
            <p className="line-clamp-2 text-sm text-fg-muted">{subtitle}</p>
          </div>
        </Card>
      </Link>
    </li>
  );
}

interface TileProps {
  href: string;
  format: FormatId;
  title: string;
  subtitle: string;
  index: number;
  wide?: boolean;
}

export function HomeScreen() {
  const t = useT();
  const [, navigate] = useLocation();
  return (
    <div className="min-h-dvh">
      <section className="relative overflow-hidden bg-linear-to-b from-hero-from to-hero-to pt-[env(safe-area-inset-top)] text-white">
        <div className="mx-auto max-w-(--content-max) ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))]">
          <div className="flex min-h-14 items-center gap-3">
            <img
              src="icons/icon-192.png"
              alt=""
              width={36}
              height={36}
              className="size-9 rounded-[10px] shadow-md ring-1 ring-white/25"
            />
            <h1 className="flex-1 text-lg font-extrabold">{t('home.title')}</h1>
            <IconButton
              label={t('nav.library')}
              onClick={() => navigate('/library')}
              className="text-white! hover:bg-white/15!"
            >
              <FolderIcon />
            </IconButton>
            <IconButton
              label={t('nav.settings')}
              onClick={() => navigate('/settings')}
              className="text-white! hover:bg-white/15!"
            >
              <GearIcon />
            </IconButton>
          </div>
          <div className="rise pt-6 pb-16 sm:pt-10 sm:pb-20">
            <p className="text-3xl leading-tight font-black sm:text-4xl">{t('home.thesis')}</p>
            <p className="mt-3 max-w-xl text-white/85">{t('home.dashboard.subtitle')}</p>
          </div>
        </div>
        <div aria-hidden="true" className="mm-ruler absolute inset-x-0 bottom-0 text-white/35" />
      </section>

      <main className="mx-auto -mt-8 max-w-(--content-max) pb-8 ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))]">
        <BackupReminder />
        <Dashboard />
        <h2 className="mt-8 mb-4 text-xl font-extrabold">{t('home.formats')}</h2>
        <ul className="grid list-none grid-cols-2 gap-x-3 gap-y-4 p-0 lg:grid-cols-3">
          {MODE_IDS.map((id, index) => (
            <Tile
              key={id}
              href={`/mode/${id}`}
              format={id}
              title={t(`mode.${id}.title`)}
              subtitle={t(`mode.${id}.subtitle`)}
              index={index}
            />
          ))}
          <Tile
            href="/scanned"
            format="scanned"
            title={t('scanned.title')}
            subtitle={t('scanned.subtitle')}
            index={MODE_IDS.length}
            wide
          />
        </ul>
        <p className="mt-8 border-s-2 border-accent/40 ps-3 text-xs leading-relaxed text-fg-subtle">
          {t('home.notice')}
        </p>
      </main>
    </div>
  );
}
