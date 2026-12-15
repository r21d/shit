// R-PLANE: Lazy-loaded AX Looking Glass & aimcp+++ Capability Routes
import { Routes } from '@angular/router';

export const routes: Routes = [
  { path: '', redirectTo: 'glass', pathMatch: 'full' },
  {
    path: 'glass',
    title: 'AX Looking Glass · U2AX',
    loadComponent: () =>
      import('./s/looking-glass.module').then((m) => m.LookingGlassModuleComponent),
  },
  {
    path: 'table',
    title: 'Signal Table & Kanban · U2AX',
    loadComponent: () =>
      import('./s/table-router.module').then((m) => m.TableRouterModuleComponent),
  },
  {
    path: 'av',
    title: 'Visual & Dictateur · U2AX',
    loadComponent: () =>
      import('./s/av-beacon.module').then((m) => m.AvBeaconModuleComponent),
  },
  {
    path: 'radio',
    title: 'ENDO / EXO Radio · U2AX',
    loadComponent: () =>
      import('./s/endo-exo.module').then((m) => m.EndoExoModuleComponent),
  },
  {
    path: 'gate',
    title: 'Pre-Flight Gate · U2AX',
    loadComponent: () =>
      import('./s/preflight.module').then((m) => m.PreflightModuleComponent),
  },
  {
    path: 'pty',
    title: 'ConPTY Terminals · U2AX',
    loadComponent: () =>
      import('./s/conpty.module').then((m) => m.ConPtyModuleComponent),
  },
  {
    path: 'cores',
    title: 'JIT Compute Cores · U2AX',
    loadComponent: () =>
      import('./s/jit-cores.module').then((m) => m.JitCoresModuleComponent),
  },
  {
    path: 'culture',
    title: 'Ether Culture · U2AX',
    loadComponent: () =>
      import('./s/ether-culture.module').then((m) => m.EtherCultureModuleComponent),
  },
  {
    path: 'protos',
    title: 'Proto Chains · U2AX',
    loadComponent: () =>
      import('./s/proto-chains.module').then((m) => m.ProtoChainsModuleComponent),
  },
  { path: '**', redirectTo: 'glass' },
];
