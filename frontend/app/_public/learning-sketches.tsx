import { Check, Lightbulb, Sparkle } from "lucide-react";
import { cn } from "@/lib/utils";
import { LearningOrbit } from "./learning-orbit";
import styles from "./learning-sketches.module.css";

export function FractionSketch() {
  return (
    <div className={styles.art} aria-hidden="true">
      <div className={styles.pencilMarks} dir="ltr">½ &nbsp; +</div>
      <div className={cn(styles.paper, styles.fractionPaper)}>
        <span className={styles.tape} />
        <div className={styles.fractionDiagram}>
          <span /><span /><span /><span />
        </div>
        <div dir="ltr" className="flex items-center gap-2">
          <span className="text-lg">=</span>
          <span className={styles.fraction}>
            <span>3</span>
            <span>4</span>
          </span>
        </div>
      </div>
    </div>
  );
}

export function PracticeSketch({ hero = false }: { hero?: boolean }) {
  return (
    <div className={cn(styles.art, hero && styles.heroArt)}>
      {hero && <LearningOrbit />}
      <div className={cn(styles.paper, styles.quizPaper)} dir="ltr" aria-hidden="true">
        <div className={styles.questionMeter}><span /><span /><span /></div>
        <div className={styles.equation}>{hero ? "24 ÷ 6 = ?" : "3x = 12"}</div>
        <div className={styles.answerOptions}>
          <span>{hero ? "3" : "2"}</span>
          <span className={styles.correctAnswer}>4<Check size={14} strokeWidth={3} /></span>
          <span>{hero ? "6" : "9"}</span>
        </div>
        {hero && <span className={styles.hintSticker}><Lightbulb size={23} /></span>}
      </div>
      {!hero && <Sparkle className={styles.sparkle} aria-hidden="true" />}
    </div>
  );
}

export function ProgressSketch() {
  return (
    <div className={styles.art} aria-hidden="true">
      <div className={cn(styles.paper, styles.progressPaper)}>
        <div className={styles.chart} dir="ltr">
          <span className="h-1/3" />
          <span className="h-1/2" />
          <span className="h-2/3" />
          <span className="h-full" />
        </div>
        <div className={styles.progressNote}>
          <Check size={13} strokeWidth={3} />
          <span>תרגול הושלם</span>
        </div>
      </div>
    </div>
  );
}
