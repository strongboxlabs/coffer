import { useId, useState, type ComponentProps, type ReactNode } from 'react';

import { ActionFooter } from '@/components/ui/ActionFooter';
import { Button } from '@/components/ui/Button';
import { PHONE_FIELD_TEXT } from '@/components/ui/fieldSize';
import { Input } from '@/components/ui/Input';
import { cn } from '@/lib/cn';
import type { NotificationProvider, NotificationSubscriber } from '@/lib/types';

import { PhoneChoiceSheet } from '../home/phone/PhoneChoiceSheet';
import { PHONE_SETTING_LABEL } from '../home/phone/phoneSettingLabel';
import { EditorSheetFrame } from '../register/investment/phone/editor/EditorSheetFrame';
import { PickerRow } from '../register/investment/phone/editor/PickerRow';
import { SettingRow } from './SettingRow';
import { SwitchRow } from './SwitchRow';

/**
 * The delivery-target pieces both Notifications sections draw on a phone: the deployment's (System,
 * Notifications) and a ledger's (Settings, Notifications). They are the shared shell only: what a
 * card says about its target (`detail`), what the add form is called and which jobs it offers are the
 * caller's, so each section keeps its own desktop words (ADR-0135, shared phone pieces). The
 * caller's hook owns the request: the sheet holds the values being typed and hands them to
 * `onSubmit`, and the caller closes it when the add has gone through. The URL a target is added with
 * is write-only on the server and is never drawn back: a card has no URL line.
 */

/** A message target's severity floor, in the desktop's words. */
const SEVERITY_CHOICES = [
    { value: 'info', label: 'Everything, including routine' },
    { value: 'warning', label: 'Warnings and problems' },
    { value: 'critical', label: 'Only problems needing attention' },
] as const;

/**
 * One delivery target as a card: its name with its key in brackets, `detail` (what it hears or
 * watches, in the caller's words), the delivery line, and Remove at the right as a 44px secondary
 * button that acts at once, with no confirmation, as the desktop's does. No Remove is drawn when the
 * caller gives no `onRemove` (a ledger's target for someone who does not own the ledger).
 *
 * `showDelivered` adds the two quiet states under a clean target: "delivering", or "nothing
 * delivered yet". A failing target always says how many times and why, in the danger colour.
 */
export function TargetCard({
    target,
    detail,
    showDelivered = true,
    onRemove,
    removePending = false,
}: {
    target: NotificationSubscriber;
    detail: string;
    showDelivered?: boolean;
    onRemove?: () => void;
    removePending?: boolean;
}) {
    return (
        <div className="flex items-start justify-between gap-3 border-b border-border pb-3 last:border-0 last:pb-0">
            <div className="min-w-0 flex-1 text-sm">
                <p className="break-words font-medium">
                    {target.displayName}{' '}
                    {/* On its own line, as drawn: a key with a hyphen must not break inside its brackets. */}
                    <span className="block text-text-muted">({target.subscriberKey})</span>
                </p>
                <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>{detail}</p>
                {target.consecutiveFailures > 0 ? (
                    <p className={cn('mt-1 text-state-danger', PHONE_FIELD_TEXT.note)}>
                        {target.consecutiveFailures} consecutive failure
                        {target.consecutiveFailures === 1 ? '' : 's'}
                        {target.lastError ? ` — ${target.lastError}` : null}
                    </p>
                ) : showDelivered ? (
                    target.lastSuccessAt ? (
                        <p className={cn('mt-1 text-state-success', PHONE_FIELD_TEXT.note)}>delivering</p>
                    ) : (
                        <p className={cn('mt-1 text-text-muted', PHONE_FIELD_TEXT.note)}>nothing delivered yet</p>
                    )
                ) : null}
            </div>
            {onRemove !== undefined ? (
                <Button
                    type="button"
                    variant="secondary"
                    size="lg"
                    className="shrink-0"
                    onClick={onRemove}
                    pending={removePending}
                >
                    Remove
                </Button>
            ) : null}
        </div>
    );
}

/** What the add form holds: what a submit carries to the caller's request. */
export interface TargetFormValues {
    subscriberKey: string;
    /** The ledger form's own Name field; the deployment's has none and ignores it. */
    displayName: string;
    url: string;
    minSeverity: string;
    /** The job a heartbeat target watches; ignored for a message target. */
    monitors: string;
    /** A message target's opt-in to upgrade notices; the ledger form has none. */
    upgradeNotices: boolean;
}

/**
 * Add a target, as a full-height editor sheet: Provider (a picker row; its "— detects silence"
 * suffix kept), the amber line for a provider that cannot tell when something fails to happen, Watches
 * (a heartbeat provider only), Name (`variant="ledger"` only), the write-only URL with the line that
 * says it is never shown again, Send at (a message provider only), and "Also send upgrade notices"
 * (`variant="system"`, a message provider only). Cancel and Add target sit in equal halves; Add target
 * is off until a provider and a URL are given, as the desktop's is.
 *
 * `variant` is where the target is added: the deployment's form (System) or a ledger's (Settings).
 * It chooses the words the two desktop forms differ in. `watchLabel` names a job as the caller
 * does (the deployment marks a job "(already watched)"; a ledger writes its own job names).
 *
 * A request in flight (`pending`) holds the sheet: Close, Escape and Back refuse, and every field
 * keeps its place. A refusal is `error`, printed in the sheet.
 */
export function AddTargetSheet({
    variant,
    providers,
    watchLabel,
    pending,
    error,
    onSubmit,
    onClose,
}: {
    variant: 'system' | 'ledger';
    providers: readonly NotificationProvider[] | undefined;
    watchLabel: (monitor: string) => string;
    pending: boolean;
    error: string | null;
    onSubmit: (values: TargetFormValues) => void;
    onClose: () => void;
}) {
    const system = variant === 'system';
    const urlId = useId();
    const nameId = useId();
    const [subscriberKey, setSubscriberKey] = useState('');
    const [displayName, setDisplayName] = useState('');
    const [url, setUrl] = useState('');
    const [minSeverity, setMinSeverity] = useState('warning');
    const [monitors, setMonitors] = useState('');
    const [upgradeNotices, setUpgradeNotices] = useState(false);
    const [picker, setPicker] = useState<'provider' | 'watches' | 'severity' | null>(null);

    const chosen = providers?.find((p) => p.subscriberKey === subscriberKey);
    const addDisabled = subscriberKey === '' || url.trim() === '';
    const submit = () => {
        if (addDisabled || pending) return;
        onSubmit({ subscriberKey, displayName, url, minSeverity, monitors, upgradeNotices });
    };

    const closePicker = () => setPicker(null);
    return (
        <EditorSheetFrame
            title="Add a target"
            pending={pending}
            onClose={onClose}
            bodySections={(
                <form
                    onSubmit={(e) => {
                        e.preventDefault();
                        submit();
                    }}
                    className="flex flex-col gap-4 pt-3"
                >
                    <SettingPicker
                        label="Provider"
                        value={chosen === undefined ? null : providerLabel(chosen)}
                        placeholder="Choose…"
                        pending={pending}
                        onOpen={() => setPicker('provider')}
                    />

                    {/* Said at the point of choosing, not only in a banner afterwards: this is where
                        the decision is actually made. */}
                    {chosen && !chosen.detectsAbsence ? (
                        <p className={cn('text-state-warning', PHONE_FIELD_TEXT.note)}>
                            This target cannot tell you when something fails to happen.
                            {system
                                ? null
                                : ' Add a heartbeat target as well if you want to be told when a scheduled job stops running.'}
                        </p>
                    ) : null}

                    {/* A dead-man's switch is bound to ONE job, because its URL IS one check. Asked here
                        rather than inferred, since an unbound target would be accepted-looking and
                        receive nothing. */}
                    {chosen?.detectsAbsence ? (
                        <>
                            <SettingPicker
                                label="Watches"
                                value={monitors === '' ? null : watchLabel(monitors)}
                                placeholder="Choose the job…"
                                pending={pending}
                                onOpen={() => setPicker('watches')}
                            />
                            {system ? null : (
                                <p className={cn('-mt-2 text-text-muted', PHONE_FIELD_TEXT.note)}>
                                    One check per job, and per ledger. Re-using a ping URL across ledgers or
                                    jobs means whichever one runs holds the check green and hides the other
                                    going quiet.
                                </p>
                            )}
                        </>
                    ) : null}

                    {system ? null : (
                        <SettingRow label="Name" htmlFor={nameId}>
                            <Input
                                id={nameId}
                                type="text"
                                value={displayName}
                                onChange={(e) => setDisplayName(e.target.value)}
                                placeholder="e.g. Discord — household"
                                pending={pending}
                            />
                        </SettingRow>
                    )}

                    <SettingRow
                        label={system ? `URL ${chosen?.detectsAbsence ? '(the ping URL)' : '(the webhook)'}` : 'URL'}
                        htmlFor={urlId}
                        hint={system
                            ? 'Stored encrypted and never shown again — a webhook URL usually carries its own token.'
                            : 'Stored encrypted and never shown again.'}
                    >
                        <Input
                            id={urlId}
                            type="url"
                            autoCapitalize="off"
                            autoCorrect="off"
                            value={url}
                            onChange={(e) => setUrl(e.target.value)}
                            placeholder="https://…"
                            pending={pending}
                        />
                    </SettingRow>

                    {/* Severity is a MESSAGE-target control: a heartbeat target never reaches a severity
                        floor, so offering the choice would be a control that changes nothing. What a
                        heartbeat does instead is said here, because it is the question the missing
                        picker provokes. */}
                    {chosen?.detectsAbsence ? (
                        <p className={cn('text-text-muted', PHONE_FIELD_TEXT.note)}>
                            Reports every run of the job it watches: a success pings the URL, a failure
                            posts to <code>/fail</code> so the check goes red immediately. There is no
                            severity to choose — this URL is one check, and it is either alive or down.
                        </p>
                    ) : (
                        <SettingPicker
                            label="Send at"
                            value={SEVERITY_CHOICES.find((c) => c.value === minSeverity)?.label ?? null}
                            placeholder=""
                            pending={pending}
                            onOpen={() => setPicker('severity')}
                        />
                    )}

                    {/* The one topic a target hears only by asking: a new release is news, and a target
                        set to "everything" must not start receiving it unasked. */}
                    {system && chosen && !chosen.detectsAbsence ? (
                        <SwitchRow
                            label="Also send upgrade notices"
                            hint="Off by default. This target hears that a new release is available only if you tick this."
                            checked={upgradeNotices}
                            onChange={(e) => setUpgradeNotices(e.target.checked)}
                            pending={pending}
                        />
                    ) : null}

                    {error !== null ? (
                        <p role="alert" className={cn('text-state-danger', PHONE_FIELD_TEXT.note)}>{error}</p>
                    ) : null}
                </form>
            )}
            footer={(
                <ActionFooter
                    layout="stacked"
                    cancel={{ label: 'Cancel', onClick: onClose, pending }}
                    confirm={{
                        label: 'Add target',
                        pendingLabel: 'Adding…',
                        onClick: submit,
                        disabled: addDisabled,
                        pending,
                    }}
                />
            )}
            besideSheets={picker === null ? null : (
                <PickerSheet
                    kind={picker}
                    providers={providers}
                    chosen={chosen}
                    watchLabel={watchLabel}
                    subscriberKey={subscriberKey}
                    monitors={monitors}
                    minSeverity={minSeverity}
                    onProvider={(key) => {
                        setSubscriberKey(key);
                        closePicker();
                    }}
                    onWatches={(m) => { setMonitors(m); closePicker(); }}
                    onSeverity={(v) => { setMinSeverity(v); closePicker(); }}
                    onClose={closePicker}
                />
            )}
        />
    );
}

/**
 * A picker row captioned as the form's text fields are (`SettingRow`): the setting's word in sentence
 * case at the note size, not a capitals caption, so every caption in the sheet is one style.
 */
function SettingPicker({ label, ...row }: Omit<ComponentProps<typeof PickerRow>, 'caption' | 'id'>) {
    const id = useId();
    return (
        <PickerRow
            {...row}
            id={id}
            label={label}
            caption={<label htmlFor={id} className={PHONE_SETTING_LABEL}>{label}</label>}
        />
    );
}

/** A provider as the desktop's select names it: its name, and "— detects silence" for a heartbeat. */
function providerLabel(p: NotificationProvider): string {
    return `${p.displayName}${p.detectsAbsence ? ' — detects silence' : ''}`;
}

/** The choice sheet one of the form's picker rows opens. */
function PickerSheet({
    kind, providers, chosen, watchLabel, subscriberKey, monitors, minSeverity,
    onProvider, onWatches, onSeverity, onClose,
}: {
    kind: 'provider' | 'watches' | 'severity';
    providers: readonly NotificationProvider[] | undefined;
    chosen: NotificationProvider | undefined;
    watchLabel: (monitor: string) => string;
    subscriberKey: string;
    monitors: string;
    minSeverity: string;
    onProvider: (key: string) => void;
    onWatches: (monitor: string) => void;
    onSeverity: (value: string) => void;
    onClose: () => void;
}): ReactNode {
    if (kind === 'provider') {
        return (
            <PhoneChoiceSheet
                title="Provider"
                options={(providers ?? []).map((p) => ({ value: p.subscriberKey, label: providerLabel(p) }))}
                value={subscriberKey}
                onPick={onProvider}
                onClose={onClose}
            />
        );
    }
    if (kind === 'watches') {
        return (
            <PhoneChoiceSheet
                title="Watches"
                options={(chosen?.monitors ?? []).map((m) => ({ value: m, label: watchLabel(m) }))}
                value={monitors}
                onPick={onWatches}
                onClose={onClose}
            />
        );
    }
    return (
        <PhoneChoiceSheet
            title="Send at"
            options={SEVERITY_CHOICES.map((c) => ({ value: c.value, label: c.label }))}
            value={minSeverity}
            onPick={onSeverity}
            onClose={onClose}
        />
    );
}
