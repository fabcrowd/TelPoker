import styles from "./Table.module.css";

/** The page's shape while it loads, so the first paint does not jump. `bar` draws the top bar's strip, before there is a real one. */
export function TableLoading({ bar = false }: { bar?: boolean }) {
  return (
    <div className={`${styles.loading} ${bar ? styles.loadingPage : ""}`} aria-busy="true" data-testid="table-loading">
      {bar ? <div className={styles.loadingBar} aria-hidden="true" /> : null}
      <div className={styles.loadingRoom}>
        <div className={styles.loadingFelt} aria-hidden="true" />
      </div>
      <span className="sr-only">Loading the table...</span>
    </div>
  );
}
