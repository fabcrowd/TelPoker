export default function PlayerNotFound() {
  return (
    <div className="card card-narrow">
      <h1>Player not found</h1>
      <p data-testid="player-not-found">No player with that username.</p>
    </div>
  );
}
