import { card } from '@/ui/tokens'

const bar = 'animate-pulse rounded-md bg-hover'

/** Placeholder shown while the workspace refreshes from the server. */
export function WorkspaceSkeleton() {
  return <div className="grid gap-5" role="status" aria-live="polite" aria-label="Refreshing workspace">
    <span className="sr-only">Refreshing…</span>
    <section className={`${card} flex flex-col justify-between gap-4 px-6 py-5 sm:flex-row sm:items-center`}>
      <div className="grid gap-2">
        <div className={`${bar} h-3 w-28`} />
        <div className={`${bar} h-7 w-56 max-w-full`} />
        <div className={`${bar} h-3 w-72 max-w-full`} />
      </div>
      <div className="flex gap-2">
        <div className={`${bar} h-9 w-28`} />
        <div className={`${bar} h-9 w-36`} />
      </div>
    </section>
    <div className="grid gap-4 sm:grid-cols-3">
      {[0, 1, 2].map(index => <section key={index} className={`${card} grid gap-3 px-5 py-4`}>
        <div className={`${bar} h-3 w-24`} />
        <div className={`${bar} h-8 w-20`} />
        <div className={`${bar} h-3 w-32`} />
      </section>)}
    </div>
    <section className={`${card} grid gap-4 px-6 py-5`}>
      <div className={`${bar} h-4 w-36`} />
      <div className={`${bar} h-44 w-full`} />
    </section>
    <div className="grid gap-5 lg:grid-cols-2">
      {[0, 1].map(index => <section key={index} className={`${card} grid gap-3 px-6 py-5`}>
        <div className={`${bar} h-4 w-32`} />
        <div className={`${bar} h-40 w-full`} />
      </section>)}
    </div>
  </div>
}
