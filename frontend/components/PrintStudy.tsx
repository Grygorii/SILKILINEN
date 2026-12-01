'use client';

import { useRef, useState } from 'react';
import { Expand, X } from 'lucide-react';
import Image from 'next/image';
import styles from './PrintStudy.module.css';

export default function PrintStudy({ src, alt }: { src: string; alt: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [opened, setOpened] = useState(false);

  function openPrint() {
    setOpened(true);
    dialog.current?.showModal();
  }

  return (
    <>
      <button type="button" className={styles.sample} onClick={openPrint}
        aria-haspopup="dialog" aria-controls="print-study" aria-label="Inside the print. View the Grand Tour illustration">
        <Image src={src} alt="" fill sizes="(max-width: 700px) 28vw, 21vw" />
        <span className={styles.tab}><Expand size={16} aria-hidden="true" /> Inside the print</span>
      </button>
      <dialog ref={dialog} id="print-study" aria-labelledby="print-study-title" className={styles.dialog}
        onClick={event => { if (event.target === event.currentTarget) dialog.current?.close(); }}>
        <div className={styles.sheet}>
          <div className={styles.art}>
            {opened && <Image src={src} alt={alt} fill sizes="(max-width: 700px) 90vw, 540px" />}
          </div>
          <div className={styles.notes}>
            <h2 id="print-study-title">Inside the print</h2>
            <p className={styles.intro}>Three of the places in Sabreen’s drawing for The Grand Tour.</p>
            <dl>
              <dt>Egypt</dt><dd>The pyramid she could see from her rooftop and a palm from Hurghada, beside the Red Sea.</dd>
              <dt>Greece</dt><dd>A column for the Acropolis in Athens. The stars recall a night sky in Crete.</dd>
              <dt>Ireland</dt><dd>The swans she saw here for the first time, and the harp her husband gave her.</dd>
            </dl>
          </div>
          <button type="button" className={styles.close} onClick={() => dialog.current?.close()} aria-label="Close print details" autoFocus>
            <X size={20} aria-hidden="true" />
          </button>
        </div>
      </dialog>
    </>
  );
}
