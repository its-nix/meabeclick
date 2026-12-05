"use client";

import { useState } from "react";
import { Pause, Play } from "lucide-react";
import styles from "./learning-sketches.module.css";

const icons = ["triangular-ruler", "game-die", "graduation-cap"];

export function LearningOrbit() {
  const [paused, setPaused] = useState(false);

  return (
    <>
      <div className={styles.orbit} data-orbit="" data-paused={paused} aria-hidden="true">
        {icons.map(icon => (
          <img key={icon} className={styles.orbitIcon} src={`/images/subjects/${icon}.svg`} width="48" height="48" alt="" />
        ))}
      </div>
      <button
        type="button"
        className={styles.orbitToggle}
        aria-label={paused ? "הפעלת תנועת האיורים" : "השהיית תנועת האיורים"}
        onClick={() => setPaused(value => !value)}
      >
        {paused ? <Play size={15} aria-hidden="true" /> : <Pause size={15} aria-hidden="true" />}
      </button>
    </>
  );
}
