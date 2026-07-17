import 'bootstrap/dist/css/bootstrap.min.css';
import 'bootstrap/dist/js/bootstrap.bundle.min.js';

function App() {
  return <Button name="Example button" onClick={() => undefined} />;
}

interface Props {
  name: string;
  onClick: () => void;
}

export function Button({ name, onClick }: Props) {
  return (
    <button className="btn btn-primary" type="button" onClick={onClick}>
      {name}
    </button>
  );
}

export function Alert() {
  return (
    <div className="alert alert-info" role="alert">
      Example alert
    </div>
  );
}

export default App;
