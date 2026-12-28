import type { LinkOptions } from '@tanstack/react-router';

import { Panel, PanelBody } from '@/components/ui/Panel';
import { SegmentedControl } from '@/components/ui/SegmentedControl';
import { cn } from '@/lib/cn';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { ACCENTS, DENSITIES, THEMES, type AccentId, type DensityId, type ThemeId } from '@/lib/theme';

import { PageFooterDock } from '../../ledgers/phone/PageFooterDock';
import { PhoneSectionPage } from '../../ledgers/phone/PhoneSectionPage';
import { Preview } from '../AppearancePanel';
import { LAYOUT_OPTIONS, useAppearanceDrafts } from '../useAppearanceDrafts';

/**
 * System, Appearance on a phone (ADR-0135 D1): the desktop panel's three staged axes and its live
 * Layout control over the same drafts (`useAppearanceDrafts`), drawn for a thumb.
 *
 * Layout is a 44px segmented control that applies at once, as the desktop's does; choosing Desktop
 * swaps this page for the desktop System page, which drops an unsaved draft. Theme, Colour and
 * Density are one panel each, their options cards: a 44px radio row (the radio, the label and its hint
 * at 13px) with the desktop's 208px preview under it, drawn unchanged. Each preview shows its own
 * option against the APPLIED values of the other two axes, never the drafts, so selecting moves a
 * radio and nothing else.
 *
 * While a draft differs from what is applied, a `PageFooterDock` sits at the foot with the desktop's
 * note over Cancel and Save; when nothing differs the dock is gone and the page ends with "Up to
 * date.". A refused write still applies for the session (ADR-0132 D1); nothing new is printed.
 *
 * It draws its own `PhoneSectionPage` because the dock is the page's footer, outside the scroll;
 * the System page hands it the trail and the back handler.
 */
export function AppearancePhone({
    trail,
    onBack,
}: {
    trail: readonly { label: string; to?: LinkOptions }[];
    onBack: () => void;
}) {
    const {
        layoutPreference, setLayoutPreference,
        appliedTheme, appliedAccent, appliedDensity,
        draftTheme, setDraftTheme, draftAccent, setDraftAccent, draftDensity, setDraftDensity,
        dirty, apply, cancel,
    } = useAppearanceDrafts();

    return (
        <PhoneSectionPage
            trail={trail}
            onBack={onBack}
            footer={dirty ? (
                <PageFooterDock
                    note="Not saved yet — the previews show what you would get."
                    cancel={{ label: 'Cancel', onClick: cancel }}
                    confirm={{ label: 'Save', onClick: apply }}
                />
            ) : undefined}
        >
            <section className="space-y-3">
                <header className="space-y-1">
                    <h2 className="text-base font-semibold">Appearance</h2>
                    <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                        Applies to this browser only — it is not stored against your
                        account, so each device can differ.
                    </p>
                </header>

                <Panel>
                    <PanelBody>
                        <div className="flex flex-col gap-2">
                            <h3 className="text-sm font-semibold">Layout</h3>
                            <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                                Applies at once, to this browser only. Automatic gives a phone the
                                phone layout, and every other device the desktop layout.
                            </p>
                            <SegmentedControl
                                label="Layout"
                                size="touch"
                                options={LAYOUT_OPTIONS}
                                value={layoutPreference}
                                onChange={setLayoutPreference}
                                className="w-full"
                            />
                        </div>
                    </PanelBody>
                </Panel>

                <Panel>
                    <PanelBody>
                        <fieldset className="flex flex-col gap-2">
                            <legend className="mb-2 text-sm font-semibold">Theme</legend>
                            {THEMES.map((t) => (
                                <Option
                                    key={t.id}
                                    name="theme"
                                    id={t.id}
                                    label={t.label}
                                    hint={t.hint}
                                    checked={t.id === draftTheme}
                                    onSelect={() => setDraftTheme(t.id)}
                                    theme={t.id}
                                    accent={appliedAccent}
                                    density={appliedDensity}
                                />
                            ))}
                        </fieldset>
                    </PanelBody>
                </Panel>

                <Panel>
                    <PanelBody>
                        <fieldset className="flex flex-col gap-2">
                            <legend className="mb-2 text-sm font-semibold">Colour</legend>
                            <p className={cn('-mt-1 mb-1 text-text-muted', PHONE_FIELD_TEXT.note)}>
                                Each choice regenerates the accent and the neutral ground
                                together, so it is a different palette rather than a tint
                                over the same one. Shown in your current theme — if you
                                are also changing the theme above, save first and these
                                will redraw against it.
                            </p>
                            {ACCENTS.map((a) => (
                                <Option
                                    key={a.id}
                                    name="accent"
                                    id={a.id}
                                    label={a.label}
                                    hint={a.hint}
                                    checked={a.id === draftAccent}
                                    onSelect={() => setDraftAccent(a.id)}
                                    theme={appliedTheme}
                                    accent={a.id}
                                    density={appliedDensity}
                                />
                            ))}
                        </fieldset>
                    </PanelBody>
                </Panel>

                <Panel>
                    <PanelBody>
                        <fieldset className="flex flex-col gap-2">
                            <legend className="mb-2 text-sm font-semibold">Density</legend>
                            <p className={cn('-mt-1 mb-1 text-text-muted', PHONE_FIELD_TEXT.note)}>
                                Changes the space between things — padding, gaps and row
                                height. Text, icons and controls stay the same size, so
                                nothing gets harder to read or to hit.
                            </p>
                            {DENSITIES.map((d) => (
                                <Option
                                    key={d.id}
                                    name="density"
                                    id={d.id}
                                    label={d.label}
                                    hint={d.hint}
                                    checked={d.id === draftDensity}
                                    onSelect={() => setDraftDensity(d.id)}
                                    theme={appliedTheme}
                                    accent={appliedAccent}
                                    density={d.id}
                                    previewRows={6}
                                />
                            ))}
                        </fieldset>
                    </PanelBody>
                </Panel>

                {dirty ? null : (
                    <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>Up to date.</p>
                )}
            </section>
        </PhoneSectionPage>
    );
}

/**
 * One option as a card: a 44px radio row, then the preview under it. The whole card is the label, so
 * a tap anywhere on it chooses the option. The radio is named by the label and described by the hint
 * (without them its name would be the whole card, "LightThe default.").
 */
function Option({
    name, id, label, hint, checked, onSelect, theme, accent, density, previewRows,
}: {
    name: string;
    id: string;
    label: string;
    hint: string;
    checked: boolean;
    onSelect: () => void;
    theme: ThemeId;
    accent: AccentId;
    density: DensityId;
    /** Rows in this option's preview: density needs a tall sample to show anything. */
    previewRows?: number;
}) {
    return (
        <label
            className={cn(
                'block cursor-pointer border p-3',
                checked ? 'border-accent bg-accent-soft/40' : 'border-border',
            )}
        >
            <span className="flex min-h-control-44px items-start gap-3">
                <input
                    type="radio"
                    name={name}
                    value={id}
                    checked={checked}
                    onChange={onSelect}
                    className="mt-0.5 size-icon-lg flex-none accent-accent"
                    aria-labelledby={`${name}-${id}-label`}
                    aria-describedby={`${name}-${id}-hint`}
                />
                <span className="min-w-0 flex-1">
                    <span id={`${name}-${id}-label`} className="block text-base font-medium">
                        {label}
                    </span>
                    <span id={`${name}-${id}-hint`} className={cn('block text-text-muted', PHONE_FIELD_TEXT.note)}>
                        {hint}
                    </span>
                </span>
            </span>
            <span className="mt-2 block pl-8">
                <Preview theme={theme} accent={accent} density={density} rows={previewRows} />
            </span>
        </label>
    );
}
