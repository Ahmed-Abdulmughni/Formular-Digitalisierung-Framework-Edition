import './App.css';
import {
  BrowserRouter,
  Routes,
  Route,
  Navigate,
  Link as RouterLink,
} from 'react-router-dom';

import { Header } from './components/Header';
import ManagerLogin from './components/ManagerLogin';

// Zuarbeit
import { JsonFormsDemo } from './components/JsonFormsDemo';
import { ZuarbeitEditor } from './components/ZuarbeitEditor';

// Dozenten
import { JsonFormsDozenten } from './components/jsonFormsDozenten';
import { DozentenEditor } from './components/DozentenEditor';

// Autofill-Module
import { AutofillManager } from './components/AutofillManager';

// Rahmenplan;
// import { RahmenPlan } from './components/Rahmenplan';

import {
  Box,
  Card,
  CardActionArea,
  CardContent,
  Typography,
  Grid,
} from '@mui/material';

const Tile = ({
  to,
  title,
  desc,
}: {
  to: string;
  title: string;
  desc: string;
}) => (
  <Card
    elevation={0}
    sx={{
      height: '100%',
      border: 1,
      borderColor: 'divider',
      borderRadius: 3,
      transition:
        'transform 0.2s ease, box-shadow 0.2s ease, border-color 0.2s ease',
      '&:hover': {
        transform: 'translateY(-2px)',
        boxShadow: 3,
        borderColor: 'primary.main',
      },
    }}>
    <CardActionArea
      component={RouterLink}
      to={to}
      sx={{
        height: '100%',
        alignItems: 'stretch',
        borderRadius: 3,
      }}>
      <CardContent sx={{ p: 3 }}>
        <Typography variant="h6" sx={{ fontWeight: 600, mb: 1 }}>
          {title}
        </Typography>

        <Typography
          variant="body2"
          color="text.secondary"
          sx={{ lineHeight: 1.6 }}>
          {desc}
        </Typography>
      </CardContent>
    </CardActionArea>
  </Card>
);

const Overview = () => (
  <Box sx={{ maxWidth: 1100, mx: 'auto', p: 2 }}>
    <Typography variant="h4" sx={{ mb: 2 }}>
      Übersicht
    </Typography>
    <Grid container spacing={2}>
      <Grid item xs={12} md={6}>
        <Tile
          to="/zuarbeit"
          title="Zuarbeit"
          desc="Komplette Liste & Editor der Zuarbeitsblätter"
        />
      </Grid>
      <Grid item xs={12} md={6}>
        <Tile
          to="/dozenten-uebersicht"
          title="Dozenten + Dozentenblatt"
          desc="Dozenten verwalten oder Dozentenblätter bearbeiten"
        />
      </Grid>
      <Grid item xs={12} md={6}>
        <Tile
          to="/autofill"
          title="Autofill-Module"
          desc="Modulliste für automatische Vorbelegung bearbeiten"
        />
      </Grid>
      <Grid item xs={12} md={6}>
        <Tile to="/Rahmenplan" title="Rahmenplan" desc="Rahmenplan Erstellen" />
      </Grid>
    </Grid>
  </Box>
);

const DozentenUebersicht = () => (
  <Box sx={{ maxWidth: 1100, mx: 'auto', p: 2 }}>
    <Typography variant="h5" sx={{ mb: 2 }}>
      Dozenten + Dozentenblatt
    </Typography>
    <Grid container spacing={2}>
      <Grid item xs={12} md={6}>
        <Tile
          to="/dozenten/new"
          title="Dozenten"
          desc="Neuen Dozenten anlegen (Stammdaten & Kontakt)"
        />
      </Grid>
      <Grid item xs={12} md={6}>
        <Tile
          to="/dozentenblatt"
          title="Dozentenblatt"
          desc="Dozentenblätter mit Lehrveranstaltungen und Verfügbarkeit bearbeiten"
        />
      </Grid>
    </Grid>
  </Box>
);

const App = () => {
  return (
    <BrowserRouter>
      <Header />
      <Routes>
        {/* Übersicht */}
        <Route path="/" element={<Overview />} />

        {/* Zuarbeit */}
        <Route path="/zuarbeit" element={<JsonFormsDemo />} />
        <Route path="/zuarbeit/:id" element={<ZuarbeitEditor />} />

        {/* Dozenten + Dozentenblatt */}
        <Route path="/dozenten-uebersicht" element={<DozentenUebersicht />} />
        <Route
          path="/dozenten"
          element={<JsonFormsDozenten mode="stammdaten" showAddButton={true} />}
        />
        <Route path="/dozenten/:id" element={<DozentenEditor />} />
        <Route
          path="/dozentenblatt"
          element={<JsonFormsDozenten mode="full" showAddButton={false} />}
        />
        <Route path="/dozentenblatt/:id" element={<DozentenEditor />} />

        {/* NEU: Autofill-Module */}
        <Route path="/autofill" element={<AutofillManager />} />

        {/* NEU: Autofill-Module */}

        {/* Login */}
        <Route path="/login" element={<ManagerLogin />} />

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </BrowserRouter>
  );
};

export default App;
