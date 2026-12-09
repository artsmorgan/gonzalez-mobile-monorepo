import React, { useCallback, useEffect, useRef, useState } from 'react';
import PlanillasDocsLoginModal from './PlanillasDocsLoginModal';
import { registrarHostPlanillasDocs } from '@/hooks/planillasDocsPrompt';

/**
 * Se monta UNA vez en la raíz de la app. Muestra la ventana de acceso a Planillas cuando una tarea en segundo plano (como sincronizar un checklist guardado
 * sin conexión) necesita el token especial y ya venció. Si la persona cierra la ventana, la tarea conserva su acción pendiente.
 */
export default function PlanillasDocsPromptHost({ refreshAccessToken, logout }: { refreshAccessToken: () => Promise<boolean>; logout: () => Promise<unknown> }) {
  const [visible, setVisible] = useState(false);
  const resolver = useRef<((ok: boolean) => void) | null>(null);

  const cerrar = useCallback((ok: boolean) => {
    setVisible(false);
    resolver.current?.(ok);
    resolver.current = null;
  }, []);

  useEffect(() => {
    registrarHostPlanillasDocs({
      abrir: () => new Promise<boolean>((resolve) => {
        resolver.current = resolve;
        setVisible(true);
      }),
    });
    return () => registrarHostPlanillasDocs(null);
  }, []);

  return <PlanillasDocsLoginModal visible={visible} refreshAccessToken={refreshAccessToken} logout={logout} onSuccess={() => cerrar(true)} onDismiss={() => cerrar(false)} />;
}
