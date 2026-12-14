import { useCallback, useState } from 'react';

// The data an editor was seeded from, held with its version (FU-100, ADR-0126).
//
// A version check only guards the edit if the version sent is the one of the data the
// form was built from. An editor that reads the version from a live, refetching query
// when Save is pressed gets a newer one after any background refetch (window focus,
// an invalidation after another save) while its fields still show the old values: the
// check passes and the save overwrites the other writer's change. So an editor holds its
// subject here instead: the first value `live` takes is kept, a later one (a refetch
// bringing a newer version while the form is open) is NOT adopted, and the only way to
// change it is `reseat`, which the conflict dialog's Use current calls with the data it
// was handed. The save then names the seeded version, conflicts, and shows the dialog.
export interface Seeded<T> {
    /** The data the form was seeded from; undefined until `live` first has a value. */
    seed: T | undefined;
    /** Take `next` as the seed: the editor was re-seated from the thing as it is now. */
    reseat: (next: T) => void;
}

export function useSeeded<T>(live: T): { seed: T; reseat: (next: T) => void };
export function useSeeded<T>(live: T | undefined): Seeded<T>;
export function useSeeded<T>(live: T | undefined): Seeded<T> {
    const [seed, setSeed] = useState<T | undefined>(live);
    // Set during render, as React allows for state derived from props: the first value
    // `live` takes becomes the seed, in the same pass.
    if (seed === undefined && live !== undefined) setSeed(live);
    const reseat = useCallback((next: T) => setSeed(next), []);
    return { seed: seed ?? live, reseat };
}
