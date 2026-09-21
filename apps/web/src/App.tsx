const apiUrl = import.meta.env.VITE_API_URL ?? "http://localhost:3001";

export default function App() {
  return (
    <main
      style={{
        fontFamily: "system-ui, sans-serif",
        minHeight: "100vh",
        display: "grid",
        placeItems: "center",
        margin: 0,
      }}
    >
      <div style={{ textAlign: "center" }}>
        <h1>DoctoresRD</h1>
        <p>Doctor discovery and booking for the Dominican Republic.</p>
        <p style={{ color: "#666", fontSize: "0.875rem" }}>
          API: {apiUrl}
        </p>
      </div>
    </main>
  );
}
