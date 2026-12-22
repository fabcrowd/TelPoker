export const SAMPLE_DATA_TEXT = "Sample data: these statistics come from synthetic test hands, not real play.";

export function SampleDataBanner({ show }: { show: boolean | undefined }) {
  if (!show) return null;
  return (
    <div className="banner" role="note" data-testid="sample-data-banner">
      {SAMPLE_DATA_TEXT}
    </div>
  );
}
