import React from 'react'

export const MatchListSkeleton: React.FC<{ count?: number }> = ({ count = 5 }) => (
  <div className="space-y-2 animate-pulse">
    {Array.from({ length: count }).map((_, i) => (
      <div
        key={i}
        className="card-surface rounded-xl px-4 py-3.5 flex items-center justify-between gap-4"
      >
        <div className="space-y-2 w-24">
          <div className="h-4 w-16 rounded bg-slate-200" />
          <div className="h-3 w-20 rounded bg-slate-100" />
        </div>
        <div className="flex items-center gap-2.5">
          <div className="w-11 h-11 rounded-lg bg-slate-200" />
          <div className="space-y-1.5">
            <div className="h-3.5 w-16 rounded bg-slate-200" />
            <div className="h-3 w-12 rounded bg-slate-100" />
          </div>
        </div>
        <div className="space-y-1.5 w-24">
          <div className="h-4 w-20 rounded bg-slate-200" />
          <div className="h-3 w-14 rounded bg-slate-100" />
        </div>
        <div className="flex items-center gap-1">
          {Array.from({ length: 6 }).map((__, j) => (
            <div key={j} className="w-7 h-7 rounded-md bg-slate-100" />
          ))}
        </div>
      </div>
    ))}
  </div>
)

export const OverviewSkeleton: React.FC = () => (
  <div className="space-y-5 animate-pulse">
    <div className="card-surface rounded-2xl p-5 flex items-center justify-between">
      <div className="flex items-center gap-4">
        <div className="w-14 h-14 rounded-xl bg-slate-200" />
        <div className="space-y-2">
          <div className="h-5 w-36 rounded bg-slate-200" />
          <div className="h-3.5 w-52 rounded bg-slate-100" />
        </div>
      </div>
      <div className="w-24 h-12 rounded-xl bg-slate-100" />
    </div>
    <MatchListSkeleton count={4} />
  </div>
)

export const LiveCardsSkeleton: React.FC = () => (
  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-3.5 animate-pulse">
    {Array.from({ length: 5 }).map((_, i) => (
      <div key={i} className="card-surface rounded-2xl p-4 space-y-3">
        <div className="flex items-center gap-2.5">
          <div className="w-10 h-10 rounded-xl bg-slate-200" />
          <div className="space-y-1.5 flex-1">
            <div className="h-3.5 w-20 rounded bg-slate-200" />
            <div className="h-3 w-14 rounded bg-slate-100" />
          </div>
        </div>
        <div className="h-16 rounded-xl bg-slate-100" />
        <div className="h-4 rounded bg-slate-100" />
        <div className="space-y-1.5">
          <div className="h-6 rounded bg-slate-100" />
          <div className="h-6 rounded bg-slate-100" />
        </div>
      </div>
    ))}
  </div>
)
