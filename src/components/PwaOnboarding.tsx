import { ArrowLeft, ArrowRight, Activity, BarChart3, ChartNoAxesCombined, Check, MessageCircle, Radio, ShieldCheck, Sparkles, Ticket } from 'lucide-react';
import { useState } from 'react';
import { LogoMark, Wordmark } from '../components/ui/Logo';

const slides = [
  { eyebrow: '01 / LIVE PROP RESEARCH', title: 'THE GAME WITHIN THE GAME.', description: 'Explore player props across leagues. Start with the markets and lines that matter to your research.', icon: Radio, tag: 'LIVE BOARD', accent: 'Live markets at a glance' },
  { eyebrow: '02 / PLAYER ANALYSIS', title: 'LOOK CLOSER. THINK CLEARER.', description: 'Review player trends, historical hit rates, matchup context, and the numbers behind each line.', icon: BarChart3, tag: 'PLAYER LAB', accent: 'Trends · Hit rates · Matchups' },
  { eyebrow: '03 / EDGE RESEARCH', title: 'NUMBERS BEFORE NARRATIVES.', description: 'Compare projections and available prices to evaluate potential value. Estimates are not guarantees.', icon: ChartNoAxesCombined, tag: 'EDGE SCANNER', accent: 'Compare lines and projections' },
  { eyebrow: '04 / YOUR PICKS', title: 'KEEP YOUR RESEARCH ORGANIZED.', description: 'Build slips, group tracked players into named parlays, and follow results as picks settle.', icon: Ticket, tag: 'MY PICKS', accent: 'Track · Organize · Review' },
  { eyebrow: '05 / THE COMMUNITY', title: 'BETTER RESEARCH STARTS WITH CONTEXT.', description: 'Share ideas and discuss the slate with the PropPulse member community.', icon: MessageCircle, tag: 'COMMUNITY', accent: 'Connect with members' },
];

export function PwaOnboarding({ onComplete }: { onComplete: () => void }) {
  const [index, setIndex] = useState(0);
  const slide = slides[index];
  const Icon = slide.icon;
  const last = index === slides.length - 1;

  return (
    <main className="relative flex min-h-[100dvh] flex-col overflow-hidden bg-[#07090d] px-6 pb-[max(env(safe-area-inset-bottom),22px)] pt-[max(env(safe-area-inset-top),22px)] text-white" data-pwa-onboarding>
      <div aria-hidden className="pointer-events-none absolute inset-0 overflow-hidden">
        <div className="absolute -right-40 top-[24%] h-[420px] w-[420px] rounded-full bg-accent/[0.10] blur-[130px]" />
        <div className="absolute -left-44 bottom-[8%] h-[360px] w-[360px] rounded-full bg-teal/[0.08] blur-[120px]" />
      </div>
      <header className="relative z-10 flex items-center justify-between">
        <div className="flex items-center gap-2"><LogoMark size={34} /><Wordmark className="!text-lg" /></div>
        <button type="button" onClick={onComplete} className="rounded-full px-3 py-2 text-sm font-semibold text-slate-400 hover:text-white">Skip</button>
      </header>

      <div className="relative z-10 mt-9 flex gap-1.5" aria-label={`Slide ${index + 1} of ${slides.length}`}>
        {slides.map((item, i) => <span key={item.eyebrow} className={`h-1 flex-1 rounded-full transition-colors duration-300 ${i <= index ? 'bg-accent' : 'bg-white/20'}`} />)}
      </div>

      <section key={slide.eyebrow} className="relative z-10 flex flex-1 flex-col justify-center py-8" aria-live="polite">
        <p className="text-xs font-bold tracking-[0.22em] text-accent">{slide.eyebrow}</p>
        <h1 className="mt-5 max-w-xl font-display text-[clamp(2.5rem,11vw,4.5rem)] font-extrabold leading-[0.98] tracking-[-0.055em]">{slide.title}</h1>
        <p className="mt-5 max-w-md text-base leading-relaxed text-slate-400 sm:text-lg">{slide.description}</p>

        <div className="relative mx-auto mt-9 w-full max-w-[340px]">
          <div className="rounded-[2.4rem] border border-white/15 bg-gradient-to-b from-[#18212b] to-[#0d1219] p-3 shadow-[0_28px_90px_rgba(0,0,0,.55)]">
            <div className="rounded-[1.8rem] border border-white/[0.07] bg-[#090d12] p-4">
              <div className="flex items-center justify-between"><span className="text-[10px] font-bold tracking-[0.2em] text-accent">PROPPULSE</span><span className="rounded-full bg-accent/10 px-2 py-1 text-[9px] font-semibold text-accent">PREVIEW</span></div>
              <div className="mt-6 flex items-center gap-3"><div className="grid h-12 w-12 place-items-center rounded-2xl bg-accent/10 text-accent"><Icon size={25} /></div><div><p className="text-sm font-bold text-white">{slide.tag}</p><p className="mt-1 text-[10px] text-slate-500">Your research workspace</p></div></div>
              <div className="mt-5 rounded-2xl border border-white/[0.07] bg-white/[0.035] p-3">
                <div className="flex items-center justify-between"><span className="text-[10px] text-slate-400">PROPULSE TOOLS</span><Sparkles size={13} className="text-accent" /></div>
                <div className="mt-3 flex items-center gap-2"><span className="h-2 w-2 rounded-full bg-accent" /><span className="text-xs font-semibold text-slate-200">{slide.accent}</span></div>
                <div className="mt-4 grid grid-cols-3 gap-2">{[0,1,2].map(n => <div key={n} className="h-12 rounded-xl bg-white/[0.045] p-2"><div className="h-1.5 w-7 rounded bg-white/15" /><div className="mt-2 h-2 w-full rounded bg-accent/25" /></div>)}</div>
              </div>
              <div className="mt-3 flex items-center gap-2 text-[10px] text-slate-500"><ShieldCheck size={12} className="text-accent" /> Research tools, not guaranteed outcomes</div>
            </div>
          </div>
          <div className="pointer-events-none absolute -bottom-3 -right-2 -z-10 h-28 w-28 rounded-full bg-accent/10 blur-3xl" />
        </div>
      </section>

      <footer className="relative z-10 mt-auto">
        <div className="flex items-center gap-3">
          {index > 0 && <button type="button" onClick={() => setIndex(v => Math.max(0, v - 1))} aria-label="Previous slide" className="grid h-14 w-14 shrink-0 place-items-center rounded-2xl border border-white/15 text-white"><ArrowLeft size={21} /></button>}
          <button type="button" onClick={() => last ? onComplete() : setIndex(v => Math.min(slides.length - 1, v + 1))} className="flex h-14 flex-1 items-center justify-between rounded-2xl bg-accent px-5 text-base font-bold text-[#071009] shadow-[0_12px_36px_rgba(163,247,107,.16)] transition-transform active:scale-[.99]">
            <span>{last ? 'Start Researching' : 'Continue'}</span>{last ? <Check size={21} /> : <ArrowRight size={21} />}
          </button>
        </div>
        <p className="mt-4 text-center text-[10px] leading-relaxed text-slate-600">21+ · PropPulse is analytics software, not a sportsbook. Research estimates do not guarantee outcomes.</p>
      </footer>
    </main>
  );
}
