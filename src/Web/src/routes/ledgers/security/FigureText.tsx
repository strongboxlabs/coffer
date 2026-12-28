import { NoRate } from '../home/Money';

import type { Figure } from './securityFigures';

/** A printed figure: its text, or the "no rate" marker naming the rates it waits on. */
export function FigureText({ figure }: { figure: Figure }) {
    return 'noRate' in figure ? <NoRate missing={figure.noRate} /> : <>{figure.text}</>;
}
