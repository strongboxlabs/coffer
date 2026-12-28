/**
 * The spacing of each public card's body, as the desktop draws it. The desktop shell
 * (`PublicDesktopShell`) and the phone's `PublicPhoneFrame` both take it as `bodyClassName`, so a
 * card is spaced the same on either layout; an empty string is the Panel body's own padding alone.
 */
export const PUBLIC_CARD_BODY = {
    signIn: 'space-y-5',
    recoveryLogin: 'space-y-5',
    setupVerifying: '',
    setupUnavailable: 'space-y-3',
    setupChooser: 'space-y-5',
    setupForm: 'space-y-5',
    setupResult: 'space-y-6',
    inviteChecking: '',
    inviteUnavailable: 'space-y-3',
    inviteAccept: 'space-y-4',
    inviteRedeem: 'space-y-4',
    inviteResult: '',
    consent: 'space-y-5',
} as const;
