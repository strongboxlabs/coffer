import { PhoneTextButton } from '../../home/phone/phoneParts';

/**
 * What a tapped bar, band or segment of a report's chart says, directly under the chart's plot: its
 * label, period and figure in the desktop's bar-title form (`label · period · amount`) as one 13px line
 * that is cut with an ellipsis rather than wrapped (the full text is its title and what a screen reader
 * hears), and a 44px "Show transactions →" under it that opens the figure's transactions as the
 * desktop's click does. A touch screen has no hover to draw the title, so the tap selects and this line
 * says it. The line is a polite live region, so a screen reader hears the selection change.
 */
export function ChartSelectionLine({ text, onShowTransactions }: {
    text: string;
    onShowTransactions: () => void;
}) {
    return (
        <div className="flex flex-col items-start border-y border-border">
            <p
                aria-live="polite"
                title={text}
                className="w-full min-w-0 truncate whitespace-nowrap pt-2 text-[0.8125rem] leading-[1.4] text-text"
            >
                {text}
            </p>
            <PhoneTextButton textSize="note" onClick={onShowTransactions}>Show transactions →</PhoneTextButton>
        </div>
    );
}
