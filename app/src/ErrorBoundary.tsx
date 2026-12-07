import { Component, type ErrorInfo, type ReactNode } from "react";

interface Props { children: ReactNode; /** Kleine Fehleranzeige an Ort und Stelle statt der ganzen Seite. */ inline?: string }
interface State { error: Error | null; stack?: string }

/**
 * Fängt Laufzeitfehler beim Darstellen ab, damit nicht die ganze Oberfläche verschwindet.
 * Zeigt die Fehlermeldung (zum Weitergeben) und lässt es erneut versuchen.
 */
export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("trippa: Darstellungsfehler", error, info.componentStack);
    this.setState({ stack: `${error.stack ?? error.message}\n\nKomponenten:${info.componentStack ?? ""}` });
  }

  private reset = () => this.setState({ error: null, stack: undefined });

  render() {
    const { error, stack } = this.state;
    if (!error) return this.props.children;
    if (this.props.inline) {
      return (
        <div className="error-box inline">
          <b>{this.props.inline} konnte nicht angezeigt werden.</b>
          <p>{error.message}</p>
          <button className="btn small ghost" onClick={this.reset}>Erneut versuchen</button>
        </div>
      );
    }
    return (
      <div className="error-box page">
        <h2>Da ist etwas schiefgegangen</h2>
        <p>Die Ansicht ist abgestürzt. Deine Daten sind nicht betroffen.</p>
        <p className="error-msg">{error.message}</p>
        {stack && <details><summary>Details zum Weitergeben</summary><pre>{stack}</pre></details>}
        <div className="row">
          <button className="btn" onClick={this.reset}>Erneut versuchen</button>
          <button className="btn ghost" onClick={() => location.reload()}>Neu laden</button>
          {stack && <button className="btn ghost" onClick={() => navigator.clipboard?.writeText(`${error.message}\n${stack}`)}>Details kopieren</button>}
        </div>
      </div>
    );
  }
}
