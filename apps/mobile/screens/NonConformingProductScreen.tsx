import { contextoDeAccion } from '@/hooks/contextoDeAccion';
import { apiServer } from '../utils/apiServer';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Dimensions,
  Image,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View, RefreshControl } from 'react-native';
import CambiosAppsModulesModal, { type CambiosAppsModulesRow } from '@/components/CambiosAppsModulesModal';
import RecordAudioButton from '@/components/RecordAudioButton';
import AudioPreviewModal from '@/components/AudioPreviewModal';
import { ZoomableThumbnailImage, FullscreenVideoButton } from '@/components/FullscreenMediaViewer';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { resolveAppConnectivity } from '@/hooks/resolveAppConnectivity';
import * as DocumentPicker from 'expo-document-picker';
import { CameraView, useCameraPermissions } from 'expo-camera';
import getCurrentUserDigitalSignature from '@/hooks/getCurrentUserDigitalSignature';
import DateTimePicker from '@react-native-community/datetimepicker';
import SignatureScreen from 'react-native-signature-canvas';
import { Picker } from '@react-native-picker/picker';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { useVideoPlayer, VideoView } from 'expo-video';
import { convertDateTimestampToLocalString } from '@/hooks/convertDateTimestampToLocalString';
import AppHeader from '@/components/AppHeader';
import AppFooter from '@/components/AppFooter';
import SlideMenu from '@/components/SlideMenu';
import { ThemedText } from '@/components/ThemedText';
import { ThemedView } from '@/components/ThemedView';
import HierarchyPickerFields, { type HierarchyPickerValues } from '@/components/HierarchyPickerFields';
import HierarchyEmptyState from '@/components/HierarchyEmptyState';
import { formatDateDMY } from '@/utils/formatDate';
import { useAuth } from '@/contexts/AuthContext';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import type { RootStackParamList } from '../App';
import { eventBus } from '@/hooks/eventBus';
import getHoraAccion from '@/hooks/getHoraAccion';
import authedFetch from '@/hooks/authedFetch';
import { downloadAuthedUrlToDevice } from '@/hooks/downloadReportFileToDevice';
import { useQRScanner } from '@/hooks/useQRScanner';
import {
  createNonConformingProduct,
  deleteNonConformingProduct,
  deleteNonConformingProductArchivo,
  listNonConformingProductByCorpo,
  updateNonConformingProduct,
} from '@/hooks/evaluationFunctions';
import {
  filterPncFromEvaluationsCacheByCorpo,
  getStablePncRowKey,
  isPncLocalPendingRecord,
  mergeEvaluationsCachePncForCorpo,
} from '@/hooks/nonConformingProductCacheHelpers';
import {
  buildArchivoStorageListFromPncLocalAttachments,
  materializePncLocalFilesForOffline,
  pncCacheFilesFromArchivoEntries,
  resolvePncArchivosForApiRequest,
  NON_CONFORMING_PRODUCT_FILE_STORAGE_PREFIX,
  mapPncPickerTypeToStoredFileType,
} from '@/hooks/nonConformingProductFilesSync';
import { deleteFile, getLocalFileDisplayUri, saveFile, saveBase64File, persistSignatureRef, hydrateSignatureRef } from '@/hooks/fileStorage';
import { loadMainStructureTreeMerged } from '@/hooks/bitacoraMainStructureCache';
import { HIDDEN_REFRESH_CONTROL_PROPS } from '@/constants/pullToSearch';
import { appVersionQuery } from '../hooks/appVersionHeader';

type Nav = NativeStackNavigationProp<RootStackParamList, 'NonConformingProduct'>;

type MainStructureSucursalNode = { id: number; nombre: string; puestos?: { id: number; nombre: string }[] };
type MainStructureContratoNode = { id: number; nombre: string; sucursales: MainStructureSucursalNode[] };
type MainStructureDivisionNode = { id: number; nombre: string; contratos: MainStructureContratoNode[] };
type MainStructureClienteNode = { id: number; nombre: string; division: MainStructureDivisionNode[] };
type MainStructureEmpresaNode = { id: number; nombre: string; clientes: MainStructureClienteNode[] };
type MainStructureTree = MainStructureEmpresaNode[];
type TipoProductoNoConforme = { id: number; nombre: string };

type LocalFile = {
  id: string;
  type: 'image' | 'audio' | 'video' | 'document';
  name: string;
  extension: string;
  base64?: string;
  storedFileName?: string;
  uri?: string;
  mimeType?: string;
};

type PncFile = {
  id?: number;
  id_local?: string;
  type: 'image' | 'audio' | 'video' | 'document' | string;
  extension: string;
  name: string;
  original_name?: string;
  base64?: string;
  stored_file_name?: string;
  local_file_uri?: string;
  mimeType?: string;
};

type PncRecord = {
  id: number | string;
  id_local: string;
  cliente_id: number;
  corpo_id: number;
  empresa_id?: number;
  division_id?: number;
  contrato_id?: number;
  puesto_id?: number;
  isActive?: boolean;
  fecha_identificacion: string;
  responsable_cuenta: string;
  tipo_servicio_no_conforme: string;
  persona_identifico_pnc: string;
  firma_persona_identifico_pnc: string;
  descripcion: string;
  persona_origino_pnc: string;
  firma_persona_origino_pnc: string;
  accion_implementada: string;
  fecha_solucion: string;
  responsable_aprobar: string;
  firma_responsable: string;
  created_at: string;
  files?: PncFile[];
  synced?: boolean;
  type?: string; // cache marker
};

const pncFileDeletingKey = (r: PncRecord, f: PncFile, idx = 0) => {
  const fid = f.id != null ? Number(f.id) : null;
  if (fid != null && Number.isFinite(fid) && fid > 0) {
    return `${r.id || r.id_local}_${fid}`;
  }
  const n = f.name || f.original_name;
  if (n) return `${r.id || r.id_local}_${n}`;
  return `${r.id || r.id_local}_f_${idx}`;
};

const guessMimeType = (file: { type?: string; extension?: string; mimeType?: string }) => {
  if (file.mimeType) return file.mimeType;
  const ext = String(file.extension || '').replace('.', '').toLowerCase();
  const t = String(file.type || '').toLowerCase();
  if (t === 'image') return `image/${ext || 'jpeg'}`;
  if (t === 'audio') return `audio/${ext || 'mpeg'}`;
  if (t === 'video') return `video/${ext || 'mp4'}`;
  if (t === 'document') {
    if (ext === 'pdf') return 'application/pdf';
    if (ext === 'csv') return 'text/csv';
    if (ext === 'txt') return 'text/plain';
    return `application/${ext || 'octet-stream'}`;
  }
  return 'application/octet-stream';
};

const localFilePreviewUri = (file: LocalFile): string => {
  if (file.uri && String(file.uri).trim()) return String(file.uri).trim();
  if (file.storedFileName) {
    const u = getLocalFileDisplayUri(String(file.storedFileName).trim());
    if (u) return u;
  }
  if (file.base64 && String(file.base64).trim()) {
    return `data:${guessMimeType({ type: file.type, extension: file.extension, mimeType: file.mimeType })};base64,${file.base64}`;
  }
  return '';
};

type FirmaData = {
  sessionId: string;
  empleadoId: string;
  latitud: string;
  longitud: string;
  timestamp: string;
};

const isValidDate = (d: unknown): d is Date =>
  d instanceof Date && Number.isFinite(d.getTime());

/** Evita RangeError de toISOString/getFullYear con fechas inválidas o fuera de rango. */
const coerceToValidDate = (d: Date, fallback: Date = new Date()): Date =>
  isValidDate(d) ? d : fallback;

/**
 * Día de calendario local → ISO (UTC) seguro. Mediodía local evita que `toISOString` corra el día
 * respecto a lo que el usuario eligió, y mantiene el instante alineado con el resto de la app/servidor.
 */
const datePickedToSafeIso = (d: Date): string => {
  const safe = coerceToValidDate(d);
  const y = safe.getFullYear();
  const m = safe.getMonth();
  const day = safe.getDate();
  const localNoon = new Date(y, m, day, 12, 0, 0, 0);
  if (!isValidDate(localNoon)) {
    return new Date().toISOString();
  }
  try {
    return localNoon.toISOString();
  } catch {
    return new Date().toISOString();
  }
};

const parseRecordDateField = (raw: string | undefined | null, fallbackMs: number): Date => {
  if (raw == null || String(raw).trim() === '') return new Date(fallbackMs);
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const [ys, ms, ds] = s.split('-');
    const y = Number(ys);
    const mo = Number(ms);
    const day = Number(ds);
    if (Number.isFinite(y) && mo >= 1 && mo <= 12 && day >= 1 && day <= 31) {
      const localNoon = new Date(y, mo - 1, day, 12, 0, 0, 0);
      if (isValidDate(localNoon)) return localNoon;
    }
  }
  const d = new Date(s);
  return isValidDate(d) ? d : new Date(fallbackMs);
};

const horaAccionToCreatedAtIso = (horaAccion: number): string => {
  const d = new Date(horaAccion);
  if (!isValidDate(d)) return new Date().toISOString();
  try {
    return d.toISOString();
  } catch {
    return new Date().toISOString();
  }
};

const formatDateForDisplay = (d: Date): string => {
  if (!isValidDate(d)) return 'N/A';
  const y = d.getFullYear();
  const m = d.getMonth();
  const day = d.getDate();
  const localNoon = new Date(y, m, day, 12, 0, 0, 0);
  if (!isValidDate(localNoon)) return 'N/A';
  try {
    return convertDateTimestampToLocalString(localNoon.toISOString(), false);
  } catch {
    return 'N/A';
  }
};

const getBase64Only = (value: string | null | undefined): string => {
  if (!value) return '';
  const s = String(value);
  if (s.startsWith('data:')) {
    const parts = s.split(',');
    return parts.length > 1 ? parts.slice(1).join(',') : '';
  }
  return s;
};

/**
 * `firma_persona_identifico_pnc`/`firma_persona_origino_pnc` viajan al servidor en base64 puro (sin
 * prefijo `data:`) y ahora se guardan en `evaluations_cache`/`evaluations_actions` como referencia a
 * expo-files. Esto la hidrata de vuelta a un data URI para el estado del formulario (que sigue
 * tratando la firma como antes). Si `value` no es una referencia local válida, se asume base64 legado
 * (sin prefijo) y se le agrega el prefijo en vez de perderla.
 */
async function hydratePncSignatureForForm(value: string | null | undefined): Promise<string> {
  if (!value) return '';
  if (value.startsWith('data:')) return value;
  const hydrated = await hydrateSignatureRef(value);
  if (hydrated) return hydrated;
  return `data:image/png;base64,${value}`;
}

const formatSignatureForDisplay = (value: string | null | undefined): string | null => {
  if (!value) return null;
  const s = String(value);
  if (s.startsWith('data:')) return s;
  return `data:image/png;base64,${s}`;
};

const formatFirmaDateLabel = (timestamp: string | undefined): string => {
  if (!timestamp) return '';
  // El hook acepta string o number; dejamos que él parse la fecha
  return convertDateTimestampToLocalString(String(timestamp));
};

const decodeFirmaHash = (hash?: string | null) => {
  try {
    if (!hash || String(hash).trim().length === 0) return null;
    const decoded = atob(String(hash));
    const parts = decoded.split(':');
    if (parts.length !== 5) return null;
    const [sessionId, empleadoId, latitud, longitud, timestamp] = parts;
    return { sessionId, empleadoId, latitud, longitud, timestamp };
  } catch {
    return null;
  }
};

type RoleName = 'OPERATIVO' | 'SUPERVISOR' | 'ADMINISTRATIVO' | string | null;

function numOrNull(v: unknown): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function getDivisionIdFromMarcaJson(marca: any): number | null {
  const raw =
    marca?.roleDivision?.division?.id ??
    marca?.role_division?.division?.id ??
    marca?.division?.id ??
    marca?.division_id;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : null;
}

type HierarchyCorpoIds = {
  empresaId: number;
  clienteId: number;
  divisionId: number;
  contratoId: number;
  corpoId: number;
};

function findHierarchyByCorpoIn(structureArr: MainStructureTree, corpoId: number): HierarchyCorpoIds | null {
  const cid = Number(corpoId);
  for (const empresa of structureArr || []) {
    for (const cliente of empresa.clientes || []) {
      for (const division of cliente.division || []) {
        for (const contrato of division.contratos || []) {
          for (const sucursal of contrato.sucursales || []) {
            if (Number(sucursal.id) === cid) {
              return {
                empresaId: empresa.id,
                clienteId: cliente.id,
                divisionId: division.id,
                contratoId: contrato.id,
                corpoId: sucursal.id,
              };
            }
          }
        }
      }
    }
  }
  return null;
}

export default function NonConformingProductScreen() {
  // Jalar hacia abajo estando al inicio de la lista repite la búsqueda que el módulo ya hace al entrar o al cambiar los filtros
  // (la propia función resuelve si hay conexión o si trabaja con el caché).
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const onPullToSearch = async () => {
    if (isPullRefreshing) return;
    setIsPullRefreshing(true);
    try {
      await (fetchRecords());
    } catch (e) {
      console.warn('[pull-to-search] no se pudo actualizar la lista', e);
    } finally {
      setIsPullRefreshing(false);
    }
  };

  const navigation = useNavigation<Nav>();
  const { employee, refreshAccessToken, logout, accessToken } = useAuth();
  const { scanQR, QRScannerComponent } = useQRScanner();
  const appendTokenToUrl = (url: string) => {
    if (!url) return '';
    if (!accessToken || accessToken.trim().length === 0) return url;
    if (/[?&]token=/.test(url)) return url;
    const sep = url.includes('?') ? '&' : '?';
    return `${url}${sep}token=${encodeURIComponent(accessToken)}${appVersionQuery()}`;
  };

  const [isMenuVisible, setIsMenuVisible] = useState(false);

  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasCurrentMarca, setHasCurrentMarca] = useState(true);
  const [marcaDivisionId, setMarcaDivisionId] = useState<number | null>(null);
  const [marcaCorpoId, setMarcaCorpoId] = useState<number | null>(null);
  const [marcaClienteId, setMarcaClienteId] = useState<number | null>(null);
  const [marcaEmpresaId, setMarcaEmpresaId] = useState<number | null>(null);
  const [marcaContratoId, setMarcaContratoId] = useState<number | null>(null);
  const [marcaPuestoId, setMarcaPuestoId] = useState<number | null>(null);
  const [roleName, setRoleName] = useState<RoleName>(null);

  /** Filtro lista (solo visible si no OPERATIVO); precarga desde current_marca */
  const [filterEmpresaId, setFilterEmpresaId] = useState<number | null>(null);
  const [filterClienteId, setFilterClienteId] = useState<number | null>(null);
  const [filterDivisionId, setFilterDivisionId] = useState<number | null>(null);
  const [filterContratoId, setFilterContratoId] = useState<number | null>(null);
  const [filterSucursalId, setFilterSucursalId] = useState<number | null>(null);
  const [filterPuestoId, setFilterPuestoId] = useState<number | null>(null);
  const [isListFiltersExpanded, setIsListFiltersExpanded] = useState(false);
  const [deletingRecordKey, setDeletingRecordKey] = useState<string | null>(null);
  const [deletingFileKey, setDeletingFileKey] = useState<string | null>(null);
  /** Evita volver a pisar filtros desde `current_marca` en cada foco / recarga de lista. */
  const listFiltersSyncedFromMarcaOnceRef = useRef(false);
  /** Corpo del filtro de lista; ref estable para no recrear `fetchRecords` al cambiar sucursal (evita re-ejecutar useFocusEffect y volver a aplicar jerarquía desde marca). */
  const filterSucursalIdRef = useRef<number | null>(null);

  // estructura
  const [structure, setStructure] = useState<MainStructureTree>([]);
  const structureRef = useRef<MainStructureTree>([]);
  const [isStructureLoading, setIsStructureLoading] = useState(false);
  const [tiposProductoNoConforme, setTiposProductoNoConforme] = useState<TipoProductoNoConforme[]>([]);

  const [selectedEmpresaId, setSelectedEmpresaId] = useState<number | null>(null);
  const [selectedClienteId, setSelectedClienteId] = useState<number | null>(null);
  const [selectedDivisionId, setSelectedDivisionId] = useState<number | null>(null);
  const [selectedContratoId, setSelectedContratoId] = useState<number | null>(null);
  const [selectedSucursalId, setSelectedSucursalId] = useState<number | null>(null);
  const [selectedPuestoId, setSelectedPuestoId] = useState<number | null>(null);

  // lista
  const [records, setRecords] = useState<PncRecord[]>([]);
  // Con puesto elegido en el filtro (visible: no operativo) solo se listan los PNC de ese puesto. Sin filtro visible manda la búsqueda del servidor (el operativo por su puesto).
  const filtroVisible = roleName != null && roleName !== 'OPERATIVO';
  const visibleRecords = useMemo(
    () => (filterPuestoId == null || !filtroVisible ? records : records.filter((x) => Number(x.puesto_id) === Number(filterPuestoId))),
    [records, filterPuestoId, filtroVisible]
  );
  // Collapsable por tarjeta (similar a MutuosAcuerdosScreen)
  const [expanded, setExpanded] = useState<Set<string>>(new Set());

  // Modal: ver cambios (auditoría)
  const [isCambiosModalVisible, setIsCambiosModalVisible] = useState(false);
  const [cambiosTitle, setCambiosTitle] = useState<string>('Cambios');
  const [cambiosItems, setCambiosItems] = useState<CambiosAppsModulesRow[]>([]);

  // crear/editar
  const [isCreating, setIsCreating] = useState(false);
  const [editing, setEditing] = useState<{ id: number | string; id_local?: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitResponse, setSubmitResponse] = useState<{ type: 'success' | 'error', message: string } | null>(null);

  // form
  const [fechaIdentificacion, setFechaIdentificacion] = useState<Date>(new Date());
  const [showFechaIdentPicker, setShowFechaIdentPicker] = useState(false);
  const [fechaSolucion, setFechaSolucion] = useState<Date | null>(null);
  const [showFechaSolPicker, setShowFechaSolPicker] = useState(false);

  const [responsableCuenta, setResponsableCuenta] = useState('');
  const [tipoServicioNoConforme, setTipoServicioNoConforme] = useState('');
  const [personaIdentifico, setPersonaIdentifico] = useState('');
  const [firmaPersonaIdentifico, setFirmaPersonaIdentifico] = useState<string>('');
  const [descripcion, setDescripcion] = useState('');
  const [personaOrigino, setPersonaOrigino] = useState('');
  const [firmaPersonaOrigino, setFirmaPersonaOrigino] = useState<string>('');
  const [accionImplementada, setAccionImplementada] = useState('');
  const [responsableAprobar, setResponsableAprobar] = useState('');

  // firma responsable (QR/generar)
  const [firmaResponsable, setFirmaResponsable] = useState<FirmaData | null>(null);
  const [isGeneratingFirma, setIsGeneratingFirma] = useState(false);
  const [location, setLocation] = useState<{ latitude: number; longitude: number } | null>(null);

  // adjuntos
  const [imageFiles, setImageFiles] = useState<LocalFile[]>([]);
  const [audioFiles, setAudioFiles] = useState<LocalFile[]>([]);
  const [videoFiles, setVideoFiles] = useState<LocalFile[]>([]);
  const [documentFiles, setDocumentFiles] = useState<LocalFile[]>([]);
  const [audioPreview, setAudioPreview] = useState<{ uri: string; label: string } | null>(null);

  const [isPncCameraVisible, setIsPncCameraVisible] = useState(false);
  const [pncCameraPermission, requestPncCameraPermission] = useCameraPermissions();
  const pncCameraRef = useRef<CameraView | null>(null);
  const pendingPncCameraHandlerRef = useRef<((asset: { uri: string; name?: string; mimeType?: string }) => void) | null>(null);

  const openPncCamera = async (onCaptured: (asset: { uri: string; name?: string; mimeType?: string }) => void) => {
    if (!pncCameraPermission?.granted) {
      const res = await requestPncCameraPermission();
      if (!res.granted) {
        Alert.alert('Permiso denegado', 'Se necesita permiso para usar la cámara');
        return;
      }
    }
    pendingPncCameraHandlerRef.current = onCaptured;
    setIsPncCameraVisible(true);
  };

  const capturePncPhoto = async () => {
    if (!pncCameraRef.current) return;
    try {
      const photo = await pncCameraRef.current.takePictureAsync({ quality: 0.7, skipProcessing: false });
      setIsPncCameraVisible(false);
      if (!photo?.uri) {
        Alert.alert('Error', 'No se pudo capturar la foto');
        return;
      }
      const handler = pendingPncCameraHandlerRef.current;
      pendingPncCameraHandlerRef.current = null;
      handler?.({ uri: photo.uri, name: `foto_${Date.now()}.jpg`, mimeType: 'image/jpeg' });
    } catch (e: any) {
      setIsPncCameraVisible(false);
      Alert.alert('Error', e?.message || 'No se pudo capturar la foto');
    }
  };

  // modal firma dibujada
  const [signatureModalVisible, setSignatureModalVisible] = useState(false);
  const signatureRef = useRef<any>(null);
  const [signatureKey, setSignatureKey] = useState(0);
  const [signatureTarget, setSignatureTarget] = useState<'identifico' | 'origino' | null>(null);

  const signatureWebStyle = `
    .m-signature-pad { box-shadow: none; border: none; }
    .m-signature-pad--body { border: 1px solid #E0E0E0; background: #FFFFFF; }
    .m-signature-pad--footer { display: none; margin: 0px; }
    body,html { width: 100%; height: 100%; }
    canvas { background: #FFFFFF; }
  `;

  const getConnectionStatus = async (): Promise<boolean> => {
    //return false;
    const connectivity = await resolveAppConnectivity();
    return connectivity.ok;
  };

  const closeCambiosModal = () => {
    setIsCambiosModalVisible(false);
    setCambiosItems([]);
  };

  const fetchCambios = useCallback(async (tabla: string, registroId: number) => {
    const isConnected = await getConnectionStatus();
    if (!isConnected) {
      Alert.alert('Sin conexión', 'Esta función solo está disponible con conexión a internet.');
      return;
    }
    try {
      const apiUrl = apiServer();
      if (!apiUrl) throw new Error('Server URL not configured');

      const resp = await authedFetch({
        url: `${apiUrl}/api/cambios-apps-modules?tabla=${encodeURIComponent(tabla)}&registro_id=${registroId}`,
        init: {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        },
        refreshAccessToken,
        logout,
      });
      if (!resp) return;

      const data = await resp.json().catch(() => ({}));
      if (!resp.ok || !data.status) {
        throw new Error(data.message || 'No se pudieron cargar los cambios');
      }
      setCambiosItems(Array.isArray(data.data) ? data.data : []);
      setIsCambiosModalVisible(true);
    } catch (e: any) {
      Alert.alert('Error', e.message || 'No se pudieron cargar los cambios');
    }
  }, [refreshAccessToken, logout]);

  type MarcaSnapshot = {
    current: Record<string, any> | null;
    roleName: string | null;
    isOperativo: boolean;
    marcaDivisionId: number | null;
    marcaCorpoId: number | null;
    marcaClienteId: number | null;
    marcaEmpresaId: number | null;
    marcaContratoId: number | null;
    marcaPuestoId: number | null;
    filterEmpresaId: number | null;
    filterClienteId: number | null;
    filterDivisionId: number | null;
    filterContratoId: number | null;
    filterSucursalId: number | null;
  };

  const syncMarcaFromStorage = useCallback(
    async (opts?: { applyFiltersFromMarca?: boolean }): Promise<MarcaSnapshot | null> => {
      const applyFiltersFromMarca = opts?.applyFiltersFromMarca !== false;
      const currentMarcaStr = await AsyncStorage.getItem('current_marca');
      if (!currentMarcaStr) {
        setHasCurrentMarca(false);
        setMarcaDivisionId(null);
        setMarcaCorpoId(null);
        setMarcaClienteId(null);
        setMarcaEmpresaId(null);
        setMarcaContratoId(null);
        setMarcaPuestoId(null);
        setRoleName(null);
        if (applyFiltersFromMarca) {
          setFilterEmpresaId(null);
          setFilterClienteId(null);
          setFilterDivisionId(null);
          setFilterContratoId(null);
          setFilterSucursalId(null);
          setFilterPuestoId(null);
          filterSucursalIdRef.current = null;
        }
        return null;
      }
      try {
        const current = JSON.parse(currentMarcaStr);
        if (!current) {
          setHasCurrentMarca(false);
          return null;
        }
        setHasCurrentMarca(true);
        const divIdRaw = current?.roleDivision?.division?.id ?? current?.division_id;
        const corpoIdRaw = current?.corpo?.id ?? current?.corpo_id;
        const clienteIdRaw = current?.cliente?.id ?? current?.cliente_id;
        const empresaIdRaw = current?.empresa?.id ?? current?.empresa_id;
        const divId = numOrNull(divIdRaw);
        const corpoId = numOrNull(corpoIdRaw);
        const clienteId = numOrNull(clienteIdRaw);
        const empresaId = numOrNull(empresaIdRaw);
        const role =
          current?.roleDivision?.role?.nombre ??
          current?.role_division?.role?.nombre ??
          null;
        const rn = typeof role === 'string' ? role : null;

        setMarcaDivisionId(divId);
        setMarcaCorpoId(corpoId);
        setMarcaClienteId(clienteId);
        setMarcaEmpresaId(empresaId);
        const mContrato = numOrNull(current?.contrato?.id);
        const mPuesto = numOrNull(current?.puesto?.id);
        setMarcaContratoId(mContrato);
        setMarcaPuestoId(mPuesto);
        setRoleName(rn);

        const divFromMarca = getDivisionIdFromMarcaJson(current);
        const fe = numOrNull(current?.empresa?.id);
        const fc = numOrNull(current?.cliente?.id);
        const fco = numOrNull(current?.contrato?.id);
        const fs = numOrNull(current?.corpo?.id);
        if (applyFiltersFromMarca) {
          setFilterEmpresaId(fe);
          setFilterClienteId(fc);
          setFilterDivisionId(divFromMarca);
          setFilterContratoId(fco);
          setFilterSucursalId(fs);
          setFilterPuestoId(mPuesto);
          filterSucursalIdRef.current = fs;
        }

        return {
          current,
          roleName: rn,
          isOperativo: rn === 'OPERATIVO',
          marcaDivisionId: divId,
          marcaCorpoId: corpoId,
          marcaClienteId: clienteId,
          marcaEmpresaId: empresaId,
          marcaContratoId: mContrato,
          marcaPuestoId: mPuesto,
          filterEmpresaId: fe,
          filterClienteId: fc,
          filterDivisionId: divFromMarca,
          filterContratoId: fco,
          filterSucursalId: fs,
        };
      } catch {
        setHasCurrentMarca(false);
        setMarcaDivisionId(null);
        setMarcaCorpoId(null);
        setMarcaClienteId(null);
        setMarcaEmpresaId(null);
        setMarcaContratoId(null);
        setMarcaPuestoId(null);
        setRoleName(null);
        return null;
      }
    },
    []
  );

  const resetListFiltersFromCurrentMarca = useCallback(async () => {
    try {
      const currentMarcaStr = await AsyncStorage.getItem('current_marca');
      if (!currentMarcaStr) return;
      const currentMarca = JSON.parse(currentMarcaStr);
      const divId = getDivisionIdFromMarcaJson(currentMarca);
      setFilterEmpresaId(currentMarca.empresa?.id != null ? Number(currentMarca.empresa.id) : null);
      setFilterClienteId(currentMarca.cliente?.id != null ? Number(currentMarca.cliente.id) : null);
      setFilterDivisionId(divId);
      setFilterContratoId(currentMarca.contrato?.id != null ? Number(currentMarca.contrato.id) : null);
      const fs = currentMarca.corpo?.id != null ? Number(currentMarca.corpo.id) : null;
      setFilterSucursalId(fs);
      setFilterPuestoId(currentMarca.puesto?.id != null ? Number(currentMarca.puesto.id) : null);
      filterSucursalIdRef.current = fs;
    } catch (e) {
      console.error('resetListFiltersFromCurrentMarca (PNC):', e);
    }
  }, []);

  /** Prellenado de jerarquía en creación: solo datos de `current_marca` (sin rastrear corpo_id en el árbol). */
  const applyCurrentMarcaToCreateHierarchy = useCallback(async () => {
    try {
      const currentMarcaStr = await AsyncStorage.getItem('current_marca');
      if (!currentMarcaStr) return;
      const marca = JSON.parse(currentMarcaStr);
      const rn = marca?.roleDivision?.role?.nombre ?? marca?.role_division?.role?.nombre ?? null;
      if (rn === 'OPERATIVO') return;

      setSelectedEmpresaId(marca.empresa?.id != null ? Number(marca.empresa.id) : null);
      setSelectedClienteId(marca.cliente?.id != null ? Number(marca.cliente.id) : null);
      setSelectedDivisionId(getDivisionIdFromMarcaJson(marca));
      setSelectedContratoId(marca.contrato?.id != null ? Number(marca.contrato.id) : null);
      setSelectedSucursalId(marca.corpo?.id != null ? Number(marca.corpo.id) : null);
      setSelectedPuestoId(marca.puesto?.id != null ? Number(marca.puesto.id) : null);
    } catch (e) {
      console.error('applyCurrentMarcaToCreateHierarchy (PNC):', e);
    }
  }, []);

  const fetchMainStructure = useCallback(async () => {
    if (structureRef.current.length > 0) {
      setStructure(structureRef.current);
      return;
    }
    setIsStructureLoading(true);
    try {
      const merged = await loadMainStructureTreeMerged();
      const next = Array.isArray(merged) ? merged : [];
      structureRef.current = next;
      setStructure(next);
    } catch (e) {
      console.error('Error fetching main structure (PNC):', e);
      structureRef.current = [];
      setStructure([]);
    } finally {
      setIsStructureLoading(false);
    }
  }, []);

  const fetchTiposProductoNoConforme = useCallback(async () => {
    try {
      const cacheStr = await AsyncStorage.getItem('tipos_producto_no_conforme_cache');
      if (cacheStr) {
        try {
          const parsed = JSON.parse(cacheStr);
          if (Array.isArray(parsed)) setTiposProductoNoConforme(parsed);
        } catch {
          // ignore
        }
      }

      const isConnected = await getConnectionStatus();
      if (!isConnected) return;

      const apiUrl = apiServer();
      if (!apiUrl) return;

      const response = await authedFetch({
        url: `${apiUrl}/api/non-conforming-product/types`,
        init: {
          method: 'GET',
          headers: {
            'Content-Type': 'application/json',
          },
        },
        refreshAccessToken,
        logout,
      });

      if (!response || !response.ok) return;
      const data = await response.json().catch(() => ({}));
      const incoming = Array.isArray(data?.data) ? data.data : [];

      if (data?.status) {
        setTiposProductoNoConforme(incoming);
        await AsyncStorage.setItem('tipos_producto_no_conforme_cache', JSON.stringify(incoming));
      }
    } catch (e) {
      console.error('Error fetching non conforming product types:', e);
    }
  }, [refreshAccessToken, logout]);

  // --------- estructura: opciones ---------
  const empresaOptions = useMemo(() => structure.map((e) => ({ id: e.id, nombre: e.nombre })), [structure]);

  const selectedEmpresaNode = useMemo(() => {
    if (selectedEmpresaId === null) return null;
    return structure.find((e) => e.id === selectedEmpresaId) ?? null;
  }, [structure, selectedEmpresaId]);

  const clienteOptions = useMemo(() => {
    if (!selectedEmpresaNode) return [];
    return (selectedEmpresaNode.clientes || []).map((c) => ({ id: c.id, nombre: c.nombre }));
  }, [selectedEmpresaNode]);

  const selectedClienteNode = useMemo(() => {
    if (!selectedEmpresaNode || selectedClienteId === null) return null;
    return selectedEmpresaNode.clientes.find((c) => c.id === selectedClienteId) ?? null;
  }, [selectedEmpresaNode, selectedClienteId]);

  const divisionOptions = useMemo(() => {
    if (!selectedClienteNode) return [];
    return (selectedClienteNode.division || []).map((d) => ({ id: d.id, nombre: d.nombre }));
  }, [selectedClienteNode]);

  const selectedDivisionNode = useMemo(() => {
    if (!selectedClienteNode || selectedDivisionId === null) return null;
    return (selectedClienteNode.division || []).find((d) => d.id === selectedDivisionId) ?? null;
  }, [selectedClienteNode, selectedDivisionId]);

  const contratoOptions = useMemo(() => {
    if (!selectedDivisionNode) return [];
    return (selectedDivisionNode.contratos || []).map((c) => ({ id: c.id, nombre: c.nombre }));
  }, [selectedDivisionNode]);

  const selectedContratoNode = useMemo(() => {
    if (!selectedDivisionNode || selectedContratoId === null) return null;
    return (selectedDivisionNode.contratos || []).find((c) => c.id === selectedContratoId) ?? null;
  }, [selectedDivisionNode, selectedContratoId]);

  const sucursalOptions = useMemo(() => {
    if (!selectedContratoNode) return [];
    return (selectedContratoNode.sucursales || []).map((s) => ({ id: s.id, nombre: s.nombre }));
  }, [selectedContratoNode]);

  const selectedSucursalNode = useMemo(() => {
    if (!selectedContratoNode || selectedSucursalId == null) return null;
    return (selectedContratoNode.sucursales || []).find((s) => s.id === selectedSucursalId) ?? null;
  }, [selectedContratoNode, selectedSucursalId]);

  const puestoOptions = useMemo(() => {
    if (!selectedSucursalNode) return [];
    return (selectedSucursalNode.puestos || []).map((p) => ({ id: p.id, nombre: p.nombre }));
  }, [selectedSucursalNode]);

  const handleEmpresaChange = (empresaId: number | null) => {
    setSelectedEmpresaId(empresaId);
    setSelectedClienteId(null);
    setSelectedDivisionId(null);
    setSelectedContratoId(null);
    setSelectedSucursalId(null);
    setSelectedPuestoId(null);
  };

  const handleClienteChange = (clienteId: number | null) => {
    setSelectedClienteId(clienteId);
    // La división debe seleccionarse manualmente
    setSelectedDivisionId(null);
    setSelectedContratoId(null);
    setSelectedSucursalId(null);
    setSelectedPuestoId(null);
  };

  const handleFilterHierarchyChange = (v: HierarchyPickerValues) => {
    setFilterEmpresaId(v.empresaId);
    setFilterClienteId(v.clienteId);
    setFilterDivisionId(v.divisionId);
    setFilterContratoId(v.contratoId);
    filterSucursalIdRef.current = v.sucursalId;
    setFilterSucursalId(v.sucursalId);
    setFilterPuestoId(v.sucursalId != null ? (v.puestoId ?? null) : null);
    if (v.sucursalId != null) {
      void fetchRecords();
    }
  };

  const handleFormHierarchyChange = useCallback((v: HierarchyPickerValues) => {
    setSelectedEmpresaId(v.empresaId);
    setSelectedClienteId(v.clienteId);
    setSelectedDivisionId(v.divisionId);
    setSelectedContratoId(v.contratoId);
    setSelectedSucursalId(v.sucursalId);
    setSelectedPuestoId(v.puestoId ?? null);
  }, []);

  const handleSucursalChange = (sucId: number | null) => {
    setSelectedSucursalId(sucId);
    setSelectedPuestoId(null);
  };

  const filterEmpresaOptions = useMemo(() => structure ?? [], [structure]);
  const filterClienteOptionsMemo = useMemo(() => {
    const empresa = structure.find((e) => e.id === filterEmpresaId);
    return empresa?.clientes ?? [];
  }, [structure, filterEmpresaId]);
  const filterDivisionOptionsMemo = useMemo(() => {
    const cliente = filterClienteOptionsMemo.find((c) => c.id === filterClienteId);
    return cliente?.division ?? [];
  }, [filterClienteOptionsMemo, filterClienteId]);
  const filterContratoOptionsMemo = useMemo(() => {
    const division = filterDivisionOptionsMemo.find((d) => d.id === filterDivisionId);
    return division?.contratos ?? [];
  }, [filterDivisionOptionsMemo, filterDivisionId]);
  const filterSucursalOptionsMemo = useMemo(() => {
    const contrato = filterContratoOptionsMemo.find((c) => c.id === filterContratoId);
    return contrato?.sucursales ?? [];
  }, [filterContratoOptionsMemo, filterContratoId]);

  // --------- CRUD + cache ---------
  const runFetchRecords = useCallback(
    async (snap: MarcaSnapshot) => {
      try {
        setIsLoading(true);
        setError(null);

        /**
         * Listar solo con sucursal definida: OPERATIVO usa corpo de `current_marca`;
         * otros roles usan sucursal del filtro jerárquico si existe, si no el corpo de la marca actual.
         */
        const corpoId = snap.isOperativo
          ? snap.marcaCorpoId
          : numOrNull(snap.filterSucursalId) ?? snap.marcaCorpoId;

        if (!corpoId || corpoId <= 0) {
          setError(
            snap.isOperativo
              ? 'No se encontró el ID de la sucursal (corpo) en la marca actual'
              : 'Seleccione sucursal en el filtro o asegúrese de tener una marca con sucursal (corpo)'
          );
          setRecords([]);
          return;
        }

        const cacheStr = await AsyncStorage.getItem('evaluations_cache');
        let cache: any[] = [];
        if (cacheStr) {
          try {
            const parsed = JSON.parse(cacheStr);
            if (Array.isArray(parsed)) cache = parsed;
          } catch {
            cache = [];
          }
        }

        const localByCorpo = filterPncFromEvaluationsCacheByCorpo(cache, corpoId) as PncRecord[];

        const isConnected = await getConnectionStatus();
        if (!isConnected) {
          setRecords(localByCorpo);
          return;
        }

        const res = await listNonConformingProductByCorpo({
          corpo_id: String(corpoId),
          // Un operativo ve los PNC de su puesto (marca actual); si además es ejecutivo de cuenta, el servidor suma los que tiene asignados.
          puesto_id: snap.isOperativo ? snap.marcaPuestoId : null,
          refreshAccessToken,
          logout,
        });

        if (!res.status) {
          setRecords(localByCorpo);
          return;
        }

        const serverItemsRaw: PncRecord[] = (Array.isArray(res.data) ? (res.data as any[]) : []).filter(
          // Los PNC asignados al ejecutivo en otras sucursales se ven al elegir esa sucursal: aquí solo los de esta.
          (row: any) => row && row.isActive !== false && Number(row.corpo_id) === Number(corpoId)
        ) as PncRecord[];
        // Las firmas llegan en base64 desde el servidor; se guardan en expo-files y solo se
        // conserva la referencia en el cache (nunca el base64).
        const prevSyncedPnc = cache.filter(
          (it: any) => it.type === 'non_conforming_product' && !isPncLocalPendingRecord(it)
        );
        const serverItems = await Promise.all(
          serverItemsRaw.map(async (row: any) => ({
            ...row,
            firma_persona_identifico_pnc: row.firma_persona_identifico_pnc
              ? await saveBase64File({ base64: row.firma_persona_identifico_pnc, extension: 'png', type: 'image', prefix: 'pnc_firma_identifico' })
              : row.firma_persona_identifico_pnc,
            firma_persona_origino_pnc: row.firma_persona_origino_pnc
              ? await saveBase64File({ base64: row.firma_persona_origino_pnc, extension: 'png', type: 'image', prefix: 'pnc_firma_origino' })
              : row.firma_persona_origino_pnc,
          }))
        );
        const nextCache = mergeEvaluationsCachePncForCorpo(cache, serverItems, corpoId);
        await AsyncStorage.setItem('evaluations_cache', JSON.stringify(nextCache));
        // Los registros sincronizados anteriores quedaron reemplazados por los recién descargados
        // (o eliminados en servidor): sus archivos de firma locales ya son huérfanos.
        for (const prevRow of prevSyncedPnc as any[]) {
          if (prevRow.firma_persona_identifico_pnc) await deleteFile(prevRow.firma_persona_identifico_pnc).catch(() => {});
          if (prevRow.firma_persona_origino_pnc) await deleteFile(prevRow.firma_persona_origino_pnc).catch(() => {});
        }
        setRecords(filterPncFromEvaluationsCacheByCorpo(nextCache, corpoId) as PncRecord[]);
      } catch (e: any) {
        console.error('Error fetching PNC:', e);
        setError(e?.message || 'Error al cargar productos no conformes');
      } finally {
        setIsLoading(false);
      }
    },
    [refreshAccessToken, logout]
  );

  const fetchRecords = useCallback(async () => {
    const snap = await syncMarcaFromStorage({ applyFiltersFromMarca: false });
    const effectiveSnap = snap ?? {
      current: null,
      roleName,
      isOperativo: roleName === 'OPERATIVO',
      marcaDivisionId: null,
      marcaCorpoId: null,
      marcaClienteId: null,
      marcaEmpresaId: null,
      marcaContratoId: null,
      marcaPuestoId: null,
      filterEmpresaId,
      filterClienteId,
      filterDivisionId,
      filterContratoId,
      filterSucursalId: filterSucursalIdRef.current,
    };
    await runFetchRecords({
      ...effectiveSnap,
      filterSucursalId: filterSucursalIdRef.current,
    });
  }, [syncMarcaFromStorage, runFetchRecords, roleName, filterEmpresaId, filterClienteId, filterDivisionId, filterContratoId]);

  useEffect(() => {
    filterSucursalIdRef.current = filterSucursalId;
  }, [filterSucursalId]);

  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      void fetchMainStructure();
      void (async () => {
        if (!listFiltersSyncedFromMarcaOnceRef.current) {
          const marcaStr = await AsyncStorage.getItem('current_marca');
          const currentMarca = marcaStr ? JSON.parse(marcaStr) : null;
          const snap =
            currentMarca?.id != null
              ? await syncMarcaFromStorage({ applyFiltersFromMarca: true })
              : await syncMarcaFromStorage({ applyFiltersFromMarca: false });
          if (cancelled) return;
          listFiltersSyncedFromMarcaOnceRef.current = true;
          if (snap) await runFetchRecords(snap);
          else await fetchRecords();
        } else {
          await fetchRecords();
        }
      })();
      void fetchTiposProductoNoConforme();
      const handler = () => {
        void fetchRecords();
        void fetchTiposProductoNoConforme();
      };
      eventBus.on('connectionRestored', handler);
      return () => {
        cancelled = true;
        eventBus.off('connectionRestored', handler);
      };
    }, [syncMarcaFromStorage, runFetchRecords, fetchRecords, fetchTiposProductoNoConforme, fetchMainStructure])
  );

  const resetForm = (horaAccion: number) => {
    const d = new Date(horaAccion);
    const base = isValidDate(d) ? d : new Date();
    setFechaIdentificacion(base);
    setFechaSolucion(null);
    setResponsableCuenta('');
    setTipoServicioNoConforme('');
    setPersonaIdentifico('');
    setFirmaPersonaIdentifico('');
    setDescripcion('');
    setPersonaOrigino('');
    setFirmaPersonaOrigino('');
    setAccionImplementada('');
    setResponsableAprobar('');
    setFirmaResponsable(null);
    setImageFiles([]);
    setAudioFiles([]);
    setVideoFiles([]);
    setDocumentFiles([]);
  };

  const startCreate = async () => {
    const horaAccion = await getHoraAccion();
    if (!horaAccion) {
      Alert.alert('Error', 'No se pudo obtener la hora de acción');
      return;
    }
    setIsCreating(true);
    setEditing(null);
    resetForm(horaAccion);
    void applyCurrentMarcaToCreateHierarchy();
  };

  const startEditing = async (r: PncRecord) => {
    setIsCreating(true);
    setEditing({ id: r.id, id_local: r.id_local });

    if (roleName != null && roleName !== 'OPERATIVO' && structure.length) {
      const h = findHierarchyByCorpoIn(structure, Number(r.corpo_id));
      if (h) {
        setSelectedEmpresaId(h.empresaId);
        setSelectedClienteId(h.clienteId);
        setSelectedDivisionId(h.divisionId);
        setSelectedContratoId(h.contratoId);
        setSelectedSucursalId(h.corpoId);
        if (r.puesto_id != null && Number(r.puesto_id) > 0) {
          setSelectedPuestoId(Number(r.puesto_id));
        } else {
          setSelectedPuestoId(null);
        }
      } else {
        const empresaFound = structure.find((e) => (e.clientes || []).some((c) => c.id === r.cliente_id)) ?? null;
        if (empresaFound) setSelectedEmpresaId(empresaFound.id);
        setSelectedClienteId(r.cliente_id);
        setSelectedDivisionId(null);
        setSelectedContratoId(null);
        setSelectedSucursalId(null);
        setSelectedPuestoId(null);
      }
    } else if (roleName != null && roleName !== 'OPERATIVO') {
      const empresaFound = structure.find((e) => (e.clientes || []).some((c) => c.id === r.cliente_id)) ?? null;
      if (empresaFound) setSelectedEmpresaId(empresaFound.id);
      setSelectedClienteId(r.cliente_id);
      setSelectedDivisionId(null);
      setSelectedContratoId(null);
      setSelectedSucursalId(null);
      setSelectedPuestoId(null);
    }

    const horaAccion = await getHoraAccion();
    if (!horaAccion) {
      Alert.alert('Error', 'No se pudo obtener la hora de acción');
      return;
    }

    if (roleName === 'OPERATIVO' && (r.puesto_id != null || marcaPuestoId != null)) {
      setSelectedPuestoId(r.puesto_id != null ? Number(r.puesto_id) : marcaPuestoId);
    }

    setFechaIdentificacion(parseRecordDateField(r.fecha_identificacion, horaAccion));
    setFechaSolucion(r.fecha_solucion ? parseRecordDateField(r.fecha_solucion, horaAccion) : null);
    setResponsableCuenta(r.responsable_cuenta || '');
    setTipoServicioNoConforme(r.tipo_servicio_no_conforme || '');
    setPersonaIdentifico(r.persona_identifico_pnc || '');
    setFirmaPersonaIdentifico(await hydratePncSignatureForForm(r.firma_persona_identifico_pnc));
    setDescripcion(r.descripcion || '');
    setPersonaOrigino(r.persona_origino_pnc || '');
    setFirmaPersonaOrigino(await hydratePncSignatureForForm(r.firma_persona_origino_pnc));
    setAccionImplementada(r.accion_implementada || '');
    setResponsableAprobar(r.responsable_aprobar || '');

    setFirmaResponsable(null);
    setImageFiles([]);
    setAudioFiles([]);
    setVideoFiles([]);
    setDocumentFiles([]);
  };

  const cancelCreateOrEdit = async () => {
    const horaAccion = await getHoraAccion();
    if (!horaAccion) {
      Alert.alert('Error', 'No se pudo obtener la hora de acción');
      return;
    }
    setIsCreating(false);
    setEditing(null);
    resetForm(horaAccion);
  };

  const toggleExpanded = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  // --------- firmas ---------
  const openSignatureModal = (target: 'identifico' | 'origino') => {
    setSignatureTarget(target);
    setSignatureKey((k) => k + 1);
    setSignatureModalVisible(true);
  };

  const handleSignatureOK = (sig: string) => {
    if (!signatureTarget) return;
    if (signatureTarget === 'identifico') setFirmaPersonaIdentifico(sig);
    if (signatureTarget === 'origino') setFirmaPersonaOrigino(sig);
    setSignatureTarget(null);
    setSignatureModalVisible(false);
  };

  const generateFirmaResponsable = async () => {
    if (!employee) {
      Alert.alert('Error', 'No se pudo obtener el empleado');
      return;
    }

    setIsGeneratingFirma(true);
    try {
      const hash = await getCurrentUserDigitalSignature(employee);
      if (!hash) return;
      const decodedHash = decodeFirmaHash(hash);
      if (!decodedHash) {
        Alert.alert('Error', 'La firma generada no tiene el formato esperado');
        return;
      }
      setFirmaResponsable(decodedHash);
    } catch (e) {
      console.error('Error generating firma responsable:', e);
      Alert.alert('Error', 'No se pudo generar la firma');
    } finally {
      setIsGeneratingFirma(false);
    }
  };

  const handleScanQR = async () => {
    try {
      const qrData = await scanQR();
      if (!qrData) return;
      const decoded = decodeFirmaHash(qrData);
      if (!decoded) {
        Alert.alert('Error', 'El QR no tiene la estructura esperada');
        return;
      }
      setFirmaResponsable(decoded);
    } catch (e) {
      console.error('Error reading QR:', e);
      Alert.alert('Error', 'No se pudo leer el QR');
    }
  };

  // --------- archivos ---------
  /**
   * Procesa un asset ya elegido (por DocumentPicker o por la cámara) y lo agrega a la lista
   * correspondiente. Compartido por `handleAddFile` (adjuntar) y la cámara para no duplicar el
   * guardado/registro del archivo.
   */
  const addPickedPncFileAsset = async (
    type: LocalFile['type'],
    asset: { uri: string; name?: string; mimeType?: string }
  ) => {
    try {
      let extension = '';
      if (asset.name && asset.name.includes('.')) extension = asset.name.split('.').pop() || '';
      else if (asset.mimeType && asset.mimeType.includes('/')) extension = asset.mimeType.split('/').pop() || '';

      const displayName = asset.name || `archivo.${extension || 'dat'}`;
      const stem = displayName.includes('.') ? displayName.slice(0, displayName.lastIndexOf('.')) : displayName;
      const extNorm = String(extension || 'dat').replace(/^\./, '');

      const storedFileName = await saveFile({
        uri: asset.uri,
        originalName: stem.trim() || 'archivo',
        extension: extNorm,
        type: mapPncPickerTypeToStoredFileType(type),
        prefix: NON_CONFORMING_PRODUCT_FILE_STORAGE_PREFIX,
      });
      const savedUri = getLocalFileDisplayUri(storedFileName) || '';

      const localId = `local_file_${Date.now()}_${Math.random().toString(36).substring(2, 8)}`;
      const newFile: LocalFile = {
        id: localId,
        type,
        name: displayName,
        extension: extNorm,
        storedFileName,
        uri: savedUri,
        mimeType: asset.mimeType,
      };

      if (type === 'image') setImageFiles((p) => [...p, newFile]);
      else if (type === 'audio') setAudioFiles((p) => [...p, newFile]);
      else if (type === 'video') setVideoFiles((p) => [...p, newFile]);
      else setDocumentFiles((p) => [...p, newFile]);
    } catch (e) {
      console.error('Error adding file (PNC):', e);
      Alert.alert('Error', 'No se pudo agregar el archivo.');
    }
  };

  const handleAddFile = async (type: LocalFile['type']) => {
    try {
      let pickerTypes: string | string[] | undefined;
      switch (type) {
        case 'image':
          pickerTypes = ['image/*'];
          break;
        case 'audio':
          pickerTypes = ['audio/*'];
          break;
        case 'video':
          pickerTypes = ['video/*'];
          break;
        case 'document':
          pickerTypes = [
            'application/pdf',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'text/plain',
            'text/csv',
          ];
          break;
      }

      const result = await DocumentPicker.getDocumentAsync({
        type: pickerTypes,
        multiple: false,
        copyToCacheDirectory: true,
      });
      if (result.canceled || !result.assets || result.assets.length === 0) return;

      const asset = result.assets[0];
      await addPickedPncFileAsset(type, { uri: asset.uri, name: asset.name, mimeType: asset.mimeType });
    } catch (e) {
      console.error('Error picking file (PNC):', e);
      Alert.alert('Error', 'No se pudo seleccionar el archivo.');
    }
  };

  const handleRecordedAudio = async (uri: string) => {
    await addPickedPncFileAsset('audio', { uri, name: `grabacion_${Date.now()}.m4a`, mimeType: 'audio/m4a' });
  };

  const removeLocalFile = async (type: LocalFile['type'], id: string) => {
    const pickList = (t: LocalFile['type']) => {
      if (t === 'image') return imageFiles;
      if (t === 'audio') return audioFiles;
      if (t === 'video') return videoFiles;
      return documentFiles;
    };
    const target = pickList(type).find((f) => f.id === id);
    if (target?.storedFileName) {
      try {
        await deleteFile(String(target.storedFileName).trim());
      } catch {
        /* noop */
      }
    }
    if (type === 'image') setImageFiles((p) => p.filter((f) => f.id !== id));
    else if (type === 'audio') setAudioFiles((p) => p.filter((f) => f.id !== id));
    else if (type === 'video') setVideoFiles((p) => p.filter((f) => f.id !== id));
    else setDocumentFiles((p) => p.filter((f) => f.id !== id));
  };

  const buildArchivosPersistList = (): Record<string, unknown>[] =>
    buildArchivoStorageListFromPncLocalAttachments(imageFiles, audioFiles, videoFiles, documentFiles);

  const buildArchivosPayload = () => {
    return buildArchivosPersistList();
  };

  /** Sólo entradas con base64 (borrador local). Se usa para reenviar adjuntos viejos + nuevos al sincronizar. */
  const pncFilesToArchivoPayload = (pncFiles: PncFile[] | undefined) => {
    if (!pncFiles?.length) return [] as Record<string, unknown>[];
    return pncFiles
      .map((f) => {
        const sn = f.stored_file_name != null ? String(f.stored_file_name).trim() : '';
        if (sn) {
          return {
            type: String(f.type),
            extension: f.extension,
            original_name: f.original_name || f.name,
            stored_file_name: sn,
          };
        }
        const b = f.base64;
        if (!b || !String(b).trim()) return null;
        return {
          type: String(f.type),
          extension: f.extension,
          original_name: f.original_name || f.name,
          file_base64: b,
          mimeType: f.mimeType,
        };
      })
      .filter((x) => x != null) as Record<string, unknown>[];
  };

  const archivosPayloadToPncLocalFiles = (arch: any[]): PncFile[] => {
    const ts = Date.now();
    return (arch || []).map((f: any, i) => {
      const sn = f.stored_file_name != null ? String(f.stored_file_name).trim() : '';
      const loc =
        f.local_file_uri != null && String(f.local_file_uri).trim() !== ''
          ? String(f.local_file_uri).trim()
          : sn
            ? getLocalFileDisplayUri(sn)
            : '';
      return {
        id_local: `local_file_${ts}_${i}_${Math.random().toString(36).substring(2, 9)}`,
        type: f.type,
        extension: f.extension,
        name: f.original_name || `archivo.${f.extension || 'dat'}`,
        original_name: f.original_name,
        base64: f.file_base64,
        stored_file_name: sn || undefined,
        local_file_uri: loc || undefined,
        mimeType: f.mimeType,
      };
    });
  };

  const updatePncInEvaluationsCache = async (updater: (row: PncRecord) => PncRecord) => {
    const cacheStr = await AsyncStorage.getItem('evaluations_cache');
    const cache = cacheStr ? JSON.parse(cacheStr) : [];
    if (!Array.isArray(cache)) return;
    const next = cache.map((item: any) => {
      if (item.type !== 'non_conforming_product') return item;
      const row = item as PncRecord;
      return { ...updater(row), type: 'non_conforming_product' };
    });
    await AsyncStorage.setItem('evaluations_cache', JSON.stringify(next));
  };

  const handleDeleteRecordAttachment = (r: PncRecord, f: PncFile, fileIdx = 0) => {
    const fid = f.id != null ? Number(f.id) : null;
    const isServer = fid != null && Number.isFinite(fid) && fid > 0;
    Alert.alert('Eliminar adjunto', '¿Quitar este archivo del registro?', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar',
        style: 'destructive',
        onPress: () =>
          void (async () => {
            const key = pncFileDeletingKey(r, f, fileIdx);
            setDeletingFileKey(key);
            try {
              const isConnected = await getConnectionStatus();
              const pncId = typeof r.id === 'number' && r.id > 0 ? r.id : null;
              const recordLocal = String(r.id_local || '').startsWith('local-') || !r.synced;

              if (isServer && pncId && isConnected) {
                const res = await deleteNonConformingProductArchivo({
                  productoId: pncId,
                  archivoId: fid!,
                  refreshAccessToken,
                  logout,
                });
                if (!res.status) {
                  Alert.alert('Error', res.message || 'No se pudo eliminar el adjunto');
                  return;
                }
                await updatePncInEvaluationsCache((row) => {
                  if (String(row.id) !== String(r.id) && String(row.id_local) !== String(r.id_local)) {
                    return row;
                  }
                  return { ...row, files: (row.files || []).filter((x) => Number(x.id) !== fid) };
                });
                void fetchRecords();
                return;
              }

              if (isServer && pncId && !isConnected) {
                const actionsStr = await AsyncStorage.getItem('evaluations_actions');
                let actions: any[] = actionsStr ? JSON.parse(actionsStr) : [];
                if (!Array.isArray(actions)) actions = [];
                const aid = `pnc_file_del_${Date.now()}_${Math.random().toString(16).slice(2)}`;
                actions.push({
                  id: aid,
                  action: 'delete_archivo',
                  type: 'non_conforming_product',
                  payload: { productoId: pncId, archivoId: fid },
                  synced: false,
                });
                await AsyncStorage.setItem('evaluations_actions', JSON.stringify(actions));
                await updatePncInEvaluationsCache((row) => {
                  if (String(row.id) !== String(r.id) && String(row.id_local) !== String(r.id_local)) {
                    return row;
                  }
                  return { ...row, files: (row.files || []).filter((x) => Number(x.id) !== fid) };
                });
                void fetchRecords();
                Alert.alert('Cola', 'Eliminación de adjunto se sincronizará al reconectar.');
                return;
              }

              if (recordLocal) {
                await updatePncInEvaluationsCache((row) => {
                  if (String(row.id) !== String(r.id) && String(row.id_local) !== String(r.id_local)) {
                    return row;
                  }
                  return {
                    ...row,
                    files: (row.files || []).filter((x) =>
                      x.id != null && fid != null && Number(x.id) > 0
                        ? Number(x.id) !== fid
                        : x.name !== f.name
                    ),
                  };
                });
                const actionsStr = await AsyncStorage.getItem('evaluations_actions');
                let actions: any[] = actionsStr ? JSON.parse(actionsStr) : [];
                if (!Array.isArray(actions)) actions = [];
                const t = 'non_conforming_product';
                actions = actions.map((a: any) => {
                  if (a.type !== t || a.action !== 'create' || String(a.id) !== String(r.id_local)) {
                    return a;
                  }
                  const arch = Array.isArray(a.payload?.archivos) ? a.payload.archivos : [];
                  const nextArch = arch.filter(
                    (x: any) =>
                      (x?.original_name || '') !== (f.original_name || f.name) &&
                      String(x?.file_base64 || '').slice(0, 40) !== String((f as any).file_base64 || '').slice(0, 40)
                  );
                  return { ...a, payload: { ...a.payload, archivos: nextArch } };
                });
                await AsyncStorage.setItem('evaluations_actions', JSON.stringify(actions));
                void fetchRecords();
              }
            } catch (e) {
              console.error('delete PNC adjunto', e);
              Alert.alert('Error', 'No se pudo eliminar el adjunto');
            } finally {
              setDeletingFileKey(null);
            }
          })(),
      },
    ]);
  };

  const buildFileUrl = (pncId: number | undefined, file: PncFile) => {
    const hasLocalId = file.id_local !== undefined && file.id_local !== null && String(file.id_local).trim().length > 0;
    if (hasLocalId && file.base64) {
      const mime = guessMimeType(file);
      return `data:${mime};base64,${file.base64}`;
    }

    const apiUrl = apiServer();
    if (apiUrl && pncId) {
      if (file.type === 'image') return appendTokenToUrl(`${apiUrl}/api/non-conforming-product/${pncId}/get-image/${encodeURIComponent(file.name)}`);
      if (file.type === 'audio') return appendTokenToUrl(`${apiUrl}/api/non-conforming-product/${pncId}/get-audio/${encodeURIComponent(file.name)}`);
      if (file.type === 'video') return appendTokenToUrl(`${apiUrl}/api/non-conforming-product/${pncId}/get-video/${encodeURIComponent(file.name)}`);
      return appendTokenToUrl(`${apiUrl}/api/non-conforming-product/${pncId}/get-file/${encodeURIComponent(file.name)}`);
    }
    return '';
  };

  // --------- validación / requestData ---------
  const getEditingRecord = (): PncRecord | undefined => {
    if (!editing) return undefined;
    return records.find(
      (r) => String(r.id) === String(editing.id) || String(r.id_local) === String(editing.id_local)
    );
  };

  /** Hash enviado al API: nueva firma en estado, o la ya guardada en edición si no se regeneró. */
  const getFirmaResponsableHashForSave = (): string => {
    if (firmaResponsable) {
      return btoa(
        `${firmaResponsable.sessionId}:${firmaResponsable.empleadoId}:${firmaResponsable.latitud}:${firmaResponsable.longitud}:${firmaResponsable.timestamp}`
      );
    }
    const rec = getEditingRecord();
    const existing = rec?.firma_responsable;
    if (typeof existing === 'string' && existing.trim().length > 0) {
      return existing.trim();
    }
    return '';
  };

  const validateForm = () => {
    if (roleName == null) return 'Cargando contexto de marca...';
    if (roleName === 'OPERATIVO') {
      if (!hasCurrentMarca) return 'Debes tener una marca activa para usar este módulo.';
      if (!marcaClienteId || !marcaCorpoId) return 'No se pudo determinar cliente o sucursal desde la marca actual';
      if (!marcaDivisionId) return 'No se pudo determinar la división (marca actual)';
      if (!marcaEmpresaId || !marcaContratoId || !marcaPuestoId) {
        return 'No se pudo determinar empresa, contrato o puesto desde la marca actual';
      }
    } else {
      if (!selectedEmpresaId || !selectedClienteId || !selectedSucursalId) return 'Empresa, Cliente y Sucursal son obligatorios';
      if (!selectedDivisionId) return 'División es obligatoria';
      if (!selectedContratoId) return 'Contrato es obligatorio';
      if (!selectedPuestoId) return 'Debe seleccionar un puesto';
    }
    if (!personaOrigino.trim()) return 'Persona que originó el PNC es requerida';
    const firmaHash = getFirmaResponsableHashForSave();
    if (!firmaHash.trim()) return 'Firma del responsable (QR o Generar) es requerida';
    return null;
  };

  const buildRequestData = () => {
    const firmaHash = getFirmaResponsableHashForSave();
    const clienteId = roleName === 'OPERATIVO' ? marcaClienteId : selectedClienteId;
    const corpoId = roleName === 'OPERATIVO' ? marcaCorpoId : selectedSucursalId;
    const empresaId = roleName === 'OPERATIVO' ? marcaEmpresaId : selectedEmpresaId;
    const divisionId = roleName === 'OPERATIVO' ? marcaDivisionId : selectedDivisionId;
    const contratoId = roleName === 'OPERATIVO' ? marcaContratoId : selectedContratoId;
    const puestoId = roleName === 'OPERATIVO' ? marcaPuestoId : selectedPuestoId;
    return {
      cliente_id: clienteId,
      corpo_id: corpoId,
      empresa_id: Number(empresaId),
      division_id: Number(divisionId),
      contrato_id: Number(contratoId),
      puesto_id: Number(puestoId),
      fecha_identificacion: datePickedToSafeIso(fechaIdentificacion),
      responsable_cuenta: responsableCuenta.trim() || null,
      tipo_servicio_no_conforme: tipoServicioNoConforme.trim() || null,
      persona_identifico_pnc: personaIdentifico.trim() || null,
      firma_persona_identifico_pnc: getBase64Only(firmaPersonaIdentifico) || null,
      descripcion: descripcion.trim() || null,
      persona_origino_pnc: personaOrigino.trim(),
      firma_persona_origino_pnc: getBase64Only(firmaPersonaOrigino) || null,
      accion_implementada: accionImplementada.trim() || null,
      fecha_solucion: fechaSolucion ? datePickedToSafeIso(fechaSolucion) : null,
      responsable_aprobar: responsableAprobar.trim() || null,
      firma_responsable: firmaHash,
      archivos: buildArchivosPayload(),
    };
  };

  const mergeOrPushNonConformingProductCreateInQueue = async (localId: string, payload: any) => {
    const t = 'non_conforming_product';
    const actionsStr = await AsyncStorage.getItem('evaluations_actions');
    let actions: any[] = actionsStr ? JSON.parse(actionsStr) : [];
    if (!Array.isArray(actions)) actions = [];
    actions = actions.filter(
      (a: any) =>
        !(
          a.type === t &&
          a.action === 'update' &&
          (String(a.id) === String(localId) || String(a.id_local) === String(localId))
        )
    );
    const idx = actions.findIndex(
      (a: any) => a.type === t && a.action === 'create' && String(a.id) === String(localId)
    );
    if (idx !== -1) {
      actions[idx] = { ...actions[idx], payload, synced: false };
    } else {
      actions.push({
        id: localId,
        id_local: localId,
        action: 'create',
        type: t,
        payload,
        synced: false,
      });
    }
    await AsyncStorage.setItem('evaluations_actions', JSON.stringify(actions));
  };

  const upsertNonConformingProductOfflineServerUpdate = async (serverId: string | number, payload: any) => {
    const t = 'non_conforming_product';
    const actionsStr = await AsyncStorage.getItem('evaluations_actions');
    let actions: any[] = actionsStr ? JSON.parse(actionsStr) : [];
    if (!Array.isArray(actions)) actions = [];
    const sid = String(serverId);
    actions = actions.filter((a: any) => !(a.type === t && a.action === 'update' && String(a.id) === sid));
    actions.push({ id: serverId, action: 'update', type: t, payload, synced: false });
    await AsyncStorage.setItem('evaluations_actions', JSON.stringify(actions));
  };

  const removeNonConformingProductPendingCreateOrUpdateForLocalId = async (localId: string) => {
    const t = 'non_conforming_product';
    const actionsStr = await AsyncStorage.getItem('evaluations_actions');
    if (!actionsStr) return;
    let actions: any[] = JSON.parse(actionsStr) || [];
    if (!Array.isArray(actions)) actions = [];
    const updated = actions.filter(
      (a: any) =>
        !(
          a.type === t &&
          (a.action === 'create' || a.action === 'update') &&
          (String(a.id) === String(localId) || String(a.id_local) === String(localId))
        )
    );
    await AsyncStorage.setItem('evaluations_actions', JSON.stringify(updated));
  };

  const handleSave = () => {
    const validationError = validateForm();
    if (validationError) {
      Alert.alert('Error', validationError);
      return;
    }
    Alert.alert('Confirmar', '¿Desea guardar el registro?', [
      { text: 'Cancelar', style: 'cancel' },
      { text: 'Aceptar', onPress: () => void executeSave() },
    ]);
  };

  const executeSave = async () => {
    setIsSubmitting(true);
    setSubmitResponse(null);

    try {
      const requestData: any = { ...buildRequestData(), ...(await contextoDeAccion()) };
      const isConnected = await getConnectionStatus();

      // CREATE
      if (!editing) {
        if (isConnected) {
          const archivosPersist = buildArchivosPersistList();
          const resolvedArchivos = await resolvePncArchivosForApiRequest(archivosPersist);
          if (!resolvedArchivos.diskHydrationComplete) {
            Alert.alert(
              'Error',
              'No se pudieron leer uno o más archivos adjuntos en el dispositivo. Comprueba que existan y vuelve a intentar.'
            );
            return;
          }
          const res = await createNonConformingProduct({
            requestData: { ...requestData, archivos: resolvedArchivos.archivos },
            refreshAccessToken,
            logout,
          });
          if (res.status) {
            Alert.alert('Éxito', res.message || 'Registro creado correctamente');
            setTimeout(() => {
              cancelCreateOrEdit();
              fetchRecords();
            }, 2000);
          } else {
            Alert.alert('Error', res.message || 'No se pudo crear el registro');
          }
          return;
        }

        const horaAccion = await getHoraAccion();
        if (!horaAccion) {
          Alert.alert('Error', 'No se pudo obtener la hora de acción');
          return;
        }

        const localId = `local-${Date.now()}-${Math.random().toString(16).slice(2)}`;
        const nowIso = horaAccionToCreatedAtIso(horaAccion);

        const archivosPersist = buildArchivosPersistList();
        const archivosForCache = await materializePncLocalFilesForOffline(
          imageFiles,
          audioFiles,
          videoFiles,
          documentFiles
        );
        // Las firmas se guardan en expo-files; solo se conserva la referencia en cache/actions.
        const firmaIdentificoRefOffline = await persistSignatureRef({
          value: firmaPersonaIdentifico || null,
          prefix: 'pnc_firma_identifico',
        });
        const firmaOriginoRefOffline = await persistSignatureRef({
          value: firmaPersonaOrigino || null,
          prefix: 'pnc_firma_origino',
        });
        const requestDataOffline = {
          ...requestData,
          archivos: archivosPersist,
          firma_persona_identifico_pnc: firmaIdentificoRefOffline,
          firma_persona_origino_pnc: firmaOriginoRefOffline,
        };

        const localFiles: PncFile[] = pncCacheFilesFromArchivoEntries(archivosForCache);

        const localItem: PncRecord = {
          id: '',
          id_local: localId,
          cliente_id: requestData.cliente_id,
          corpo_id: requestData.corpo_id,
          empresa_id: requestData.empresa_id,
          division_id: requestData.division_id,
          contrato_id: requestData.contrato_id,
          puesto_id: requestData.puesto_id,
          fecha_identificacion: requestData.fecha_identificacion,
          responsable_cuenta: requestData.responsable_cuenta,
          tipo_servicio_no_conforme: requestData.tipo_servicio_no_conforme,
          persona_identifico_pnc: requestData.persona_identifico_pnc,
          firma_persona_identifico_pnc: firmaIdentificoRefOffline ?? '',
          descripcion: requestData.descripcion,
          persona_origino_pnc: requestData.persona_origino_pnc,
          firma_persona_origino_pnc: firmaOriginoRefOffline ?? '',
          accion_implementada: requestData.accion_implementada,
          fecha_solucion: requestData.fecha_solucion,
          responsable_aprobar: requestData.responsable_aprobar,
          firma_responsable: requestData.firma_responsable,
          created_at: nowIso,
          files: localFiles,
          synced: false,
        };

        await mergeOrPushNonConformingProductCreateInQueue(localId, requestDataOffline);

        const cacheStr = await AsyncStorage.getItem('evaluations_cache');
        const cache = cacheStr ? JSON.parse(cacheStr) : [];
        cache.push({ ...localItem, type: 'non_conforming_product' });
        await AsyncStorage.setItem('evaluations_cache', JSON.stringify(cache));

        Alert.alert('Éxito', 'El registro se sincronizará cuando vuelva la conexión.');
        setTimeout(() => {
          cancelCreateOrEdit();
          fetchRecords();
        }, 2000);
        return;
      }

      // UPDATE
      const recordId = editing.id || editing.id_local;
      const isLocal = String(editing.id).startsWith('local-') || (editing.id_local && String(editing.id_local).startsWith('local-'));
      const newArchivosOnly = buildArchivosPersistList();
      const hasNewLocalFiles = newArchivosOnly.length > 0;

      const requestDataUpdate: any = {
        ...buildRequestData(),
      };
      if (!hasNewLocalFiles) {
        delete requestDataUpdate.archivos;
      } else if (isLocal) {
        const rec = getEditingRecord();
        requestDataUpdate.archivos = [...pncFilesToArchivoPayload(rec?.files), ...newArchivosOnly];
      }

      if (isConnected && !isLocal && editing.id && !String(editing.id).startsWith('local-')) {
        let requestDataApi = requestDataUpdate;
        if (hasNewLocalFiles) {
          const resolvedUpdate = await resolvePncArchivosForApiRequest(newArchivosOnly);
          if (!resolvedUpdate.diskHydrationComplete) {
            Alert.alert(
              'Error',
              'No se pudieron leer uno o más archivos adjuntos en el dispositivo. Comprueba que existan y vuelve a intentar.'
            );
            return;
          }
          requestDataApi = { ...requestDataUpdate, archivos: resolvedUpdate.archivos };
        }
        const res = await updateNonConformingProduct({ id: String(editing.id), requestData: requestDataApi, refreshAccessToken, logout });
        if (res.status) {
          Alert.alert('Éxito', res.message || 'Registro actualizado correctamente');
          setTimeout(() => {
            cancelCreateOrEdit();
            fetchRecords();
          }, 2000);
        } else {
          Alert.alert('Error', res.message || 'No se pudo actualizar el registro');
        }
        return;
      }

      // offline update: borrador local → fusionar en pending create; servidor → un solo update encolado
      {
        // Las firmas se guardan en expo-files; solo se conserva la referencia en cache/actions. El
        // registro tal como está en cache (antes de este cambio) indica qué archivo reemplazar/borrar.
        const recForFirma = getEditingRecord();
        requestDataUpdate.firma_persona_identifico_pnc = await persistSignatureRef({
          value: firmaPersonaIdentifico || null,
          previousRef: (recForFirma as any)?.firma_persona_identifico_pnc ?? null,
          prefix: 'pnc_firma_identifico',
        });
        requestDataUpdate.firma_persona_origino_pnc = await persistSignatureRef({
          value: firmaPersonaOrigino || null,
          previousRef: (recForFirma as any)?.firma_persona_origino_pnc ?? null,
          prefix: 'pnc_firma_origino',
        });

        if (isLocal) {
          const localKey = String(editing.id_local || editing.id || recordId);
          await mergeOrPushNonConformingProductCreateInQueue(localKey, requestDataUpdate);
        } else {
          await upsertNonConformingProductOfflineServerUpdate(editing.id, requestDataUpdate);
        }

        const cacheStr = await AsyncStorage.getItem('evaluations_cache');
        const cache = cacheStr ? JSON.parse(cacheStr) : [];
        const { archivos, ...dataWithoutArchivos } = requestDataUpdate;
        const updatedCache = cache.map((item: any) => {
          if (item.type !== 'non_conforming_product') return item;
          if (!(item.id === recordId || item.id_local === recordId)) return item;
          const next: any = { ...item, ...dataWithoutArchivos, synced: false };
          if (archivos && archivos.length) {
            if (isLocal) {
              next.files = archivosPayloadToPncLocalFiles(archivos);
            } else {
              next.files = [...(item.files || []), ...archivosPayloadToPncLocalFiles(archivos)];
            }
          }
          return next;
        });
        await AsyncStorage.setItem('evaluations_cache', JSON.stringify(updatedCache));

        Alert.alert('Éxito', 'Registro guardado localmente. Se sincronizará cuando vuelva la conexión.');
        setTimeout(() => {
          cancelCreateOrEdit();
          fetchRecords();
        }, 2000);
      }
    } catch (error) {
      console.error('Error saving non conforming product:', error);
      Alert.alert('Error', 'No se pudo guardar el registro');
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = (r: PncRecord) => {
    Alert.alert('Confirmar', '¿Desea eliminar este registro?', [
      { text: 'Cancelar', style: 'cancel' },
      {
        text: 'Eliminar',
        style: 'destructive',
        onPress: () => void executeDelete(r),
      },
    ]);
  };

  const executeDelete = async (r: PncRecord) => {
    const recordKey = getStablePncRowKey(r);
    setDeletingRecordKey(recordKey);
    try {
      const isConnected = await getConnectionStatus();
      const recordId = r.id || r.id_local;
      const isLocal = String(r.id_local || '').startsWith('local-') || String(r.id || '').startsWith('local-') || !r.synced;

      if (isConnected && !isLocal && r.id && !String(r.id).startsWith('local-')) {
        const res = await deleteNonConformingProduct({ id: String(r.id), refreshAccessToken, logout });
        if (!res.status) {
          Alert.alert('Error', res.message || 'No se pudo eliminar');
          return;
        }
      } else if (isLocal) {
        await removeNonConformingProductPendingCreateOrUpdateForLocalId(String(recordId));
      } else {
        const actionsStr = await AsyncStorage.getItem('evaluations_actions');
        let actions: any[] = actionsStr ? JSON.parse(actionsStr) : [];
        if (!Array.isArray(actions)) actions = [];
        const t = 'non_conforming_product';
        const rid = String(recordId);
        actions = actions.filter((a: any) => !(a.type === t && a.action === 'delete' && String(a.id) === rid));
        actions.push({ id: recordId, action: 'delete', type: t, payload: {}, synced: false });
        await AsyncStorage.setItem('evaluations_actions', JSON.stringify(actions));
      }

      const serverPidForArchivos =
        r.id && !String(r.id).startsWith('local-') && Number.isFinite(Number(r.id)) && Number(r.id) > 0
          ? Number(r.id)
          : null;
      if (serverPidForArchivos != null) {
        const aStr = await AsyncStorage.getItem('evaluations_actions');
        let act: any[] = aStr ? JSON.parse(aStr) : [];
        if (!Array.isArray(act)) act = [];
        act = act.filter(
          (a: any) =>
            !(
              a.type === 'non_conforming_product' &&
              a.action === 'delete_archivo' &&
              Number(a.payload?.productoId) === serverPidForArchivos
            )
        );
        await AsyncStorage.setItem('evaluations_actions', JSON.stringify(act));
      }

      const cacheStr = await AsyncStorage.getItem('evaluations_cache');
      const cache = cacheStr ? JSON.parse(cacheStr) : [];
      const updatedCache = cache.filter((item: any) => !(item.type === 'non_conforming_product' && (item.id === recordId || item.id_local === recordId)));
      if (r.firma_persona_identifico_pnc) await deleteFile(r.firma_persona_identifico_pnc as any).catch(() => {});
      if (r.firma_persona_origino_pnc) await deleteFile(r.firma_persona_origino_pnc as any).catch(() => {});
      await AsyncStorage.setItem('evaluations_cache', JSON.stringify(updatedCache));

      Alert.alert('Éxito', 'Registro eliminado');
      await fetchRecords();
    } catch (e) {
      console.error('Error deleting PNC:', e);
      Alert.alert('Error', 'No se pudo eliminar');
    } finally {
      setDeletingRecordKey(null);
    }
  };

  // --------- UI helpers ---------
  const renderLocalFilesList = () => {
    const all = [...imageFiles, ...audioFiles, ...videoFiles, ...documentFiles];
    if (all.length === 0) return null;

    return (
      <ThemedView style={styles.filesList}>
        {imageFiles.map((file) => (
          <ThemedView key={file.id} style={styles.fileRow}>
            <Image
              source={{ uri: localFilePreviewUri(file) }}
              style={styles.filePreviewImage}
              resizeMode="cover"
            />
            <ThemedText numberOfLines={1} style={styles.fileName}>{file.name}</ThemedText>
            <TouchableOpacity onPress={() => removeLocalFile('image', file.id)}>
              <Ionicons name="trash" size={16} color="#FF3B30" />
            </TouchableOpacity>
          </ThemedView>
        ))}

        {audioFiles.map((file) => (
          <TouchableOpacity
            key={file.id}
            style={[styles.fileRow, styles.fileRowTall]}
            onPress={() => setAudioPreview({ uri: file.uri || getLocalFileDisplayUri(file.storedFileName || ''), label: file.name })}
          >
            <Ionicons name="mic-outline" size={16} color="#007AFF" style={styles.fileRowTallIcon} />
            <ThemedView style={styles.fileNameCol}>
              <ThemedText numberOfLines={1} style={styles.fileFormName}>
                {file.name}
              </ThemedText>
            </ThemedView>
            <TouchableOpacity onPress={() => removeLocalFile('audio', file.id)}>
              <Ionicons name="trash" size={16} color="#FF3B30" />
            </TouchableOpacity>
          </TouchableOpacity>
        ))}

        {videoFiles.map((file) => (
          <ThemedView key={file.id} style={[styles.fileRow, styles.fileRowTall]}>
            <Ionicons name="videocam-outline" size={16} color="#007AFF" style={styles.fileRowTallIcon} />
            <ThemedView style={styles.fileNameCol}>
              <ThemedText numberOfLines={1} style={styles.fileFormName}>
                {file.name}
              </ThemedText>
            </ThemedView>
            <TouchableOpacity onPress={() => removeLocalFile('video', file.id)}>
              <Ionicons name="trash" size={16} color="#FF3B30" />
            </TouchableOpacity>
          </ThemedView>
        ))}

        {documentFiles.map((file) => (
          <ThemedView key={file.id} style={styles.fileRow}>
            <Ionicons name="document-text-outline" size={16} color="#007AFF" />
            <ThemedText numberOfLines={1} style={styles.fileName}>{file.name}</ThemedText>
            <TouchableOpacity onPress={() => removeLocalFile('document', file.id)}>
              <Ionicons name="trash" size={16} color="#FF3B30" />
            </TouchableOpacity>
          </ThemedView>
        ))}
      </ThemedView>
    );
  };

  const renderForm = () => {
    const decodedFirma = firmaResponsable
      ? firmaResponsable
      : decodeFirmaHash(
        editing
          ? (records.find((r) => String(r.id) === String(editing.id) || String(r.id_local) === String(editing.id_local))?.firma_responsable || '')
          : ''
      );

    return (
      <ThemedView style={styles.formCard}>
        <ThemedText style={styles.formTitle}>{editing ? 'Editar registro' : 'Nuevo registro'}</ThemedText>

        {isStructureLoading ? (
          <ThemedView style={styles.inlineLoading}>
            <ActivityIndicator size="small" color="#007AFF" />
            <ThemedText style={styles.inlineLoadingText}>Cargando estructura...</ThemedText>
          </ThemedView>
        ) : null}

        {roleName != null && roleName !== 'OPERATIVO' ? (
          <>
            <ThemedText style={styles.sectionTitle}>Jerarquía (hasta puesto)</ThemedText>
            <HierarchyPickerFields
              marcaFallback
              structure={structure}
              levels={['cliente', 'contrato', 'sucursal', 'puesto']}
              isLoading={isStructureLoading}
              emptyPickerValue={0}
              values={{
                empresaId: selectedEmpresaId,
                clienteId: selectedClienteId,
                divisionId: selectedDivisionId,
                contratoId: selectedContratoId,
                sucursalId: selectedSucursalId,
                puestoId: selectedPuestoId,
              }}
              onChange={handleFormHierarchyChange}
              labels={{
                empresa: 'Empresa *',
                cliente: 'Cliente *',
                division: 'División *',
                contrato: 'Contrato *',
                sucursal: 'Sucursal *',
                puesto: 'Puesto *',
              }}
              renderLabel={(text) => <ThemedText style={styles.label}>{text}</ThemedText>}
              pickerStyle={styles.picker}
              fieldGroupStyle={styles.filterGroup}
            />
          </>
        ) : null}

        <ThemedText style={styles.sectionTitle}>Datos</ThemedText>

        <ThemedText style={styles.label}>Fecha identificación *</ThemedText>
        <TouchableOpacity style={styles.dateButton} onPress={() => setShowFechaIdentPicker(true)} activeOpacity={0.85}>
          <ThemedText style={styles.dateButtonText}>{formatDateForDisplay(fechaIdentificacion)}</ThemedText>
          <Ionicons name="calendar-outline" size={18} color="#007AFF" />
        </TouchableOpacity>
        {showFechaIdentPicker && (
          <DateTimePicker
            value={coerceToValidDate(fechaIdentificacion)}
            mode="date"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            onChange={(_, d) => {
              setShowFechaIdentPicker(false);
              if (d && isValidDate(d)) setFechaIdentificacion(d);
            }}
          />
        )}

        <ThemedText style={styles.label}>Responsable de la cuenta</ThemedText>
        <TextInput style={styles.input} value={responsableCuenta} onChangeText={setResponsableCuenta} placeholder="Responsable de la cuenta" placeholderTextColor="#999" />

        <ThemedText style={styles.label}>Tipo de producto no conforme</ThemedText>
        {tiposProductoNoConforme.length > 0 ? (
          <ThemedView style={styles.pickerWrapper}>
            <Picker
              selectedValue={tipoServicioNoConforme}
              onValueChange={(v) => setTipoServicioNoConforme(String(v))}
              style={styles.picker}
            >
              <Picker.Item label="Seleccione tipo de producto no conforme..." value="" color="#000000" />
              {tiposProductoNoConforme.map((tipo) => (
                <Picker.Item key={tipo.id} label={tipo.nombre} value={tipo.nombre} color="#000000" />
              ))}
            </Picker>
          </ThemedView>
        ) : (
          <TextInput style={styles.input} value={tipoServicioNoConforme} onChangeText={setTipoServicioNoConforme} placeholder="Tipo de producto no conforme" placeholderTextColor="#999" />
        )}

        <ThemedText style={styles.label}>Persona que identificó el PNC</ThemedText>
        <TextInput style={styles.input} value={personaIdentifico} onChangeText={setPersonaIdentifico} placeholder="Nombre" placeholderTextColor="#999" />

        <ThemedText style={styles.label}>Firma persona que identificó el PNC (Opcional)</ThemedText>
        {formatSignatureForDisplay(firmaPersonaIdentifico) ? (
          <Image source={{ uri: formatSignatureForDisplay(firmaPersonaIdentifico)! }} style={styles.signaturePreview} resizeMode="contain" />
        ) : null}
        <TouchableOpacity style={styles.signatureButton} onPress={() => openSignatureModal('identifico')} activeOpacity={0.85}>
          <Ionicons name="create-outline" size={18} color="#007AFF" />
          <ThemedText style={styles.signatureButtonText}>{firmaPersonaIdentifico ? 'Editar firma' : 'Agregar firma'}</ThemedText>
        </TouchableOpacity>

        <ThemedText style={styles.label}>Descripción</ThemedText>
        <TextInput style={[styles.input, styles.textArea]} value={descripcion} onChangeText={setDescripcion} placeholder="Descripción" placeholderTextColor="#999" multiline />

        <ThemedText style={styles.label}>Persona que originó el PNC *</ThemedText>
        <TextInput style={styles.input} value={personaOrigino} onChangeText={setPersonaOrigino} placeholder="Nombre" placeholderTextColor="#999" />

        <ThemedText style={styles.label}>Firma persona que originó el PNC (Opcional)</ThemedText>
        {formatSignatureForDisplay(firmaPersonaOrigino) ? (
          <Image source={{ uri: formatSignatureForDisplay(firmaPersonaOrigino)! }} style={styles.signaturePreview} resizeMode="contain" />
        ) : null}
        <TouchableOpacity style={styles.signatureButton} onPress={() => openSignatureModal('origino')} activeOpacity={0.85}>
          <Ionicons name="create-outline" size={18} color="#007AFF" />
          <ThemedText style={styles.signatureButtonText}>{firmaPersonaOrigino ? 'Editar firma' : 'Agregar firma'}</ThemedText>
        </TouchableOpacity>

        <ThemedText style={styles.label}>Acción implementada</ThemedText>
        <TextInput style={[styles.input, styles.textArea]} value={accionImplementada} onChangeText={setAccionImplementada} placeholder="Acción implementada" placeholderTextColor="#999" multiline />

        <ThemedText style={styles.label}>Fecha solución</ThemedText>
        <ThemedView style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TouchableOpacity style={[styles.dateButton, { flex: 1 }]} onPress={() => setShowFechaSolPicker(true)} activeOpacity={0.85}>
            <ThemedText style={styles.dateButtonText}>
              {fechaSolucion ? formatDateForDisplay(fechaSolucion) : 'Sin definir'}
            </ThemedText>
            <Ionicons name="calendar-outline" size={18} color="#007AFF" />
          </TouchableOpacity>
          {fechaSolucion && (
            <TouchableOpacity onPress={() => setFechaSolucion(null)} hitSlop={8}>
              <Ionicons name="close-circle" size={22} color="#999" />
            </TouchableOpacity>
          )}
        </ThemedView>
        {showFechaSolPicker && (
          <DateTimePicker
            value={coerceToValidDate(fechaSolucion ?? new Date())}
            mode="date"
            display={Platform.OS === 'ios' ? 'spinner' : 'default'}
            onChange={(_, d) => {
              setShowFechaSolPicker(false);
              if (d && isValidDate(d)) setFechaSolucion(d);
            }}
          />
        )}

        <ThemedText style={styles.label}>Responsable de aprobar</ThemedText>
        <TextInput style={styles.input} value={responsableAprobar} onChangeText={setResponsableAprobar} placeholder="Responsable de aprobar" placeholderTextColor="#999" />

        <ThemedText style={styles.sectionTitle}>Adjuntos</ThemedText>
        <ThemedView style={styles.fileIconButtonsRow}>
          <TouchableOpacity style={styles.fileIconButton} onPress={() => handleAddFile('image')}>
            <Ionicons name="image-outline" size={20} color="#007AFF" />
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.fileIconButton}
            onPress={() => openPncCamera((asset) => void addPickedPncFileAsset('image', asset))}
          >
            <Ionicons name="camera-outline" size={20} color="#007AFF" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.fileIconButton} onPress={() => handleAddFile('audio')}>
            <Ionicons name="mic-outline" size={20} color="#007AFF" />
          </TouchableOpacity>
          <RecordAudioButton
            variant="icon"
            onRecorded={handleRecordedAudio}
            buttonStyle={styles.fileIconButton}
          />
          <TouchableOpacity style={styles.fileIconButton} onPress={() => handleAddFile('video')}>
            <Ionicons name="videocam-outline" size={20} color="#007AFF" />
          </TouchableOpacity>
          <TouchableOpacity style={styles.fileIconButton} onPress={() => handleAddFile('document')}>
            <Ionicons name="document-text-outline" size={20} color="#007AFF" />
          </TouchableOpacity>
        </ThemedView>
        {renderLocalFilesList()}

        {/* Firma del responsable (digital: generar o escanear QR) */}
        <ThemedView style={styles.formGroup}>
          <ThemedText style={styles.formLabel}>Firma del responsable *</ThemedText>
          {!decodedFirma ? (
            <ThemedView style={styles.signatureButtonsRow}>
              <TouchableOpacity
                style={[styles.signatureButtonPrimary, isGeneratingFirma && styles.signatureDisabled]}
                onPress={generateFirmaResponsable}
                disabled={isGeneratingFirma}
                activeOpacity={0.85}
              >
                {isGeneratingFirma ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <>
                    <Ionicons name="finger-print" size={20} color="#FFFFFF" />
                    <ThemedText style={styles.signatureButtonPrimaryText}>{isGeneratingFirma ? 'Generando...' : 'Generar firma'}</ThemedText>
                  </>
                )}
              </TouchableOpacity>
              <TouchableOpacity style={styles.signatureButtonPrimary} onPress={handleScanQR} activeOpacity={0.85}>
                <Ionicons name="qr-code" size={20} color="#FFFFFF" />
                <ThemedText style={styles.signatureButtonPrimaryText}>Escanear QR</ThemedText>
              </TouchableOpacity>
            </ThemedView>
          ) : (
            <ThemedView style={styles.signatureInfo}>
              <ThemedText style={styles.signatureInfoTitle}>
                Información de la firma del responsable
              </ThemedText>
              <ThemedText style={styles.signatureInfoText}>
                ID de sesión: {decodedFirma.sessionId}
              </ThemedText>
              <ThemedText style={styles.signatureInfoText}>
                ID del empleado: {decodedFirma.empleadoId}
              </ThemedText>
              <ThemedText style={styles.signatureInfoText}>
                Latitud: {decodedFirma.latitud}
              </ThemedText>
              <ThemedText style={styles.signatureInfoText}>
                Longitud: {decodedFirma.longitud}
              </ThemedText>
              <ThemedText style={styles.signatureInfoText}>
                Fecha y hora: {convertDateTimestampToLocalString(new Date(Number(decodedFirma.timestamp)).toISOString())}
              </ThemedText>
            </ThemedView>
          )}
        </ThemedView>

        {submitResponse && (
          <ThemedView style={[styles.responseContainer, submitResponse.type === 'success' ? styles.responseSuccess : styles.responseError]}>
            <ThemedText style={styles.responseText}>
              {submitResponse.type === 'success' ? '✓ ' : '✗ '}
              {submitResponse.message}
            </ThemedText>
          </ThemedView>
        )}
        <ThemedView style={styles.actionButtons}>
          <TouchableOpacity 
            style={[styles.actionButton, styles.cancelButton]} 
            onPress={cancelCreateOrEdit} 
            activeOpacity={0.85}
            disabled={isSubmitting}
          >
            <Ionicons name="close" size={22} color="#FFFFFF" />
          </TouchableOpacity>
          <TouchableOpacity 
            style={[styles.actionButton, styles.saveButton, isSubmitting && styles.buttonDisabled]} 
            onPress={handleSave} 
            activeOpacity={0.85}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <ActivityIndicator size="small" color="#FFFFFF" />
            ) : (
              <Ionicons name="checkmark" size={22} color="#FFFFFF" />
            )}
          </TouchableOpacity>
        </ThemedView>
      </ThemedView>
    );
  };

  const renderListFilters = () => {
    if (roleName == null || roleName === 'OPERATIVO') return null;
    return (
      <ThemedView style={styles.listFilterCard}>
        <ThemedView style={styles.listFilterHeaderRow}>
          <TouchableOpacity style={styles.filterToggleButton} onPress={() => setIsListFiltersExpanded((e) => !e)} activeOpacity={0.85}>
            <ThemedText style={styles.filterToggleText}>Filtros</ThemedText>
            <Ionicons name={isListFiltersExpanded ? 'chevron-up' : 'chevron-down'} size={20} color="#007AFF" />
          </TouchableOpacity>
          {isListFiltersExpanded ? (
            <TouchableOpacity
              style={styles.resetFiltersButton}
              onPress={async () => {
                await resetListFiltersFromCurrentMarca();
                void fetchRecords();
              }}
              activeOpacity={0.85}
            >
              <Ionicons name="refresh" size={16} color="#FF3B30" />
              <Text style={styles.resetFiltersText}>Reiniciar</Text>
            </TouchableOpacity>
          ) : null}
        </ThemedView>
        {isListFiltersExpanded ? (
          <ThemedView style={styles.filterContent}>
            {isStructureLoading && structure.length === 0 ? (
              <ThemedView style={styles.inlineLoading}>
                <ActivityIndicator size="small" color="#007AFF" />
                <ThemedText style={styles.inlineLoadingText}>Cargando estructura...</ThemedText>
              </ThemedView>
            ) : structure.length === 0 ? (
              <HierarchyEmptyState group="filtro" />
            ) : (
              <HierarchyPickerFields
                structure={structure}
                levels={['cliente', 'contrato', 'sucursal', 'puesto']}
                isLoading={isStructureLoading && structure.length === 0}
                emptyPickerValue={0}
                values={{
                  empresaId: filterEmpresaId,
                  clienteId: filterClienteId,
                  divisionId: filterDivisionId,
                  contratoId: filterContratoId,
                  sucursalId: filterSucursalId,
                  puestoId: filterPuestoId,
                }}
                onChange={handleFilterHierarchyChange}
                labels={{ sucursal: 'Sucursal (corpo)', puesto: 'Puesto' }}
                renderLabel={(text) => <ThemedText style={styles.filterLabel}>{text}</ThemedText>}
                pickerStyle={styles.picker}
                fieldGroupStyle={styles.filterGroup}
              />
            )}
          </ThemedView>
        ) : null}
      </ThemedView>
    );
  };

  const renderList = () => {
    if (isLoading && visibleRecords.length === 0) {
      return (
        <ThemedView style={styles.centerContainer}>
          <ActivityIndicator size="large" color="#007AFF" />
          <ThemedText style={styles.loadingText}>Cargando registros...</ThemedText>
        </ThemedView>
      );
    }

    if (error && visibleRecords.length === 0) {
      return (
        <ThemedView style={styles.centerContainer}>
          <ThemedText style={styles.errorText}>{error}</ThemedText>
        </ThemedView>
      );
    }

    if (visibleRecords.length === 0 && !isLoading) {
      return (
        <ThemedView style={styles.centerContainer}>
          <ThemedText style={styles.emptyText}>No hay registros</ThemedText>
        </ThemedView>
      );
    }

    return (
        <ThemedView style={styles.listContainer}>
        {isLoading ? (
          <ThemedView style={styles.inlineLoading}>
            <ActivityIndicator size="small" color="#007AFF" />
            <ThemedText style={styles.inlineLoadingText}>Actualizando registros...</ThemedText>
          </ThemedView>
        ) : null}
        {visibleRecords.map((r) => {
          const recordKey = getStablePncRowKey(r);
          const isExpanded = expanded.has(recordKey);
          const isOffline = !r.synced || String(r.id_local || '').startsWith('local-');
          const pncId = typeof r.id === 'number' ? r.id : undefined;

          const files = Array.isArray(r.files) ? r.files : [];
          const imageFilesRemote = files.filter((f) => f.type === 'image');
          const audioFilesRemote = files.filter((f) => f.type === 'audio');
          const videoFilesRemote = files.filter((f) => f.type === 'video');
          const documentFilesRemote = files.filter((f) => f.type === 'document' || (f.type !== 'image' && f.type !== 'audio' && f.type !== 'video'));

          return (
            <ThemedView key={recordKey} style={styles.card}>
              <ThemedText style={styles.cardTitle}>
                {r.tipo_servicio_no_conforme || '—'}
              </ThemedText>

              <ThemedText style={styles.cardLine}>
                <ThemedText style={styles.cardLabel}>Fecha identificación: </ThemedText>
                <ThemedText style={styles.cardValue}>{convertDateTimestampToLocalString(String(r.fecha_identificacion || ''), false)}</ThemedText>
              </ThemedText>
              <ThemedText style={styles.cardLine}>
                <ThemedText style={styles.cardLabel}>Responsable: </ThemedText>
                <ThemedText style={styles.cardValue}>{r.responsable_cuenta || '—'}</ThemedText>
              </ThemedText>

              <TouchableOpacity style={styles.collapseButton} onPress={() => toggleExpanded(recordKey)} activeOpacity={0.85}>
                <ThemedText style={styles.collapseButtonText}>{isExpanded ? 'Ocultar detalles' : 'Ver detalles'}</ThemedText>
                <Ionicons name={isExpanded ? 'chevron-up' : 'chevron-down'} size={18} color="#007AFF" />
              </TouchableOpacity>

              {isExpanded && (
                <ThemedView style={styles.collapseContent}>
                  <ThemedText style={styles.sectionTitle}>Tipo producto no conforme</ThemedText>
                  <ThemedText style={styles.detailText}>{r.tipo_servicio_no_conforme || '—'}</ThemedText>

                  <ThemedText style={styles.sectionTitle}>Descripción</ThemedText>
                  <ThemedText style={styles.detailText}>{r.descripcion || '—'}</ThemedText>

                  <ThemedText style={styles.sectionTitle}>Acción implementada</ThemedText>
                  <ThemedText style={styles.detailText}>{r.accion_implementada || '—'}</ThemedText>

                  <ThemedText style={styles.sectionTitle}>Adjuntos</ThemedText>

                  {imageFilesRemote.length > 0 ? (
                    <>
                      <ThemedText style={styles.mediaLabel}>Imágenes</ThemedText>
                      <ThemedView style={styles.imagesList}>
                        {imageFilesRemote.map((f, idx) => {
                          const uri = buildFileUrl(pncId, f);
                          const fk = pncFileDeletingKey(r, f, idx);
                          return (
                            <ThemedView key={`${recordKey}_img_${idx}`} style={styles.imageWideWrap}>
                              <ZoomableThumbnailImage uri={uri} style={styles.imageWide} resizeMode="contain" />
                              <TouchableOpacity
                                style={styles.attachmentTrashBtn}
                                onPress={() => handleDeleteRecordAttachment(r, f, idx)}
                                disabled={deletingFileKey != null}
                                hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                              >
                                {deletingFileKey === fk ? (
                                  <ActivityIndicator size="small" color="#B00020" />
                                ) : (
                                  <Ionicons name="trash" size={20} color="#B00020" />
                                )}
                              </TouchableOpacity>
                            </ThemedView>
                          );
                        })}
                      </ThemedView>
                    </>
                  ) : null}

                  {audioFilesRemote.length > 0 ? (
                    <>
                      <ThemedText style={styles.mediaLabel}>Audios</ThemedText>
                      {audioFilesRemote.map((f, idx) => {
                        const uri = buildFileUrl(pncId, f);
                        const label = (f.original_name || f.name || `audio_${idx}`).trim();
                        const fk = pncFileDeletingKey(r, f, idx);
                        return (
                          <ThemedView key={`${recordKey}_aud_${idx}`} style={styles.mediaBlock}>
                            <ThemedView style={styles.mediaBlockHeaderRow}>
                              <ThemedText style={styles.mediaBlockHeaderTitle} numberOfLines={1}>
                                {label}
                              </ThemedText>
                              <TouchableOpacity
                                style={styles.attachmentTrashBtnInline}
                                onPress={() => handleDeleteRecordAttachment(r, f, idx)}
                                disabled={deletingFileKey != null}
                                hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                              >
                                {deletingFileKey === fk ? (
                                  <ActivityIndicator size="small" color="#B00020" />
                                ) : (
                                  <Ionicons name="trash" size={20} color="#B00020" />
                                )}
                              </TouchableOpacity>
                            </ThemedView>
                            <PncAudioPlayer sourceUrl={uri} />
                          </ThemedView>
                        );
                      })}
                    </>
                  ) : null}

                  {videoFilesRemote.length > 0 ? (
                    <>
                      <ThemedText style={styles.mediaLabel}>Videos</ThemedText>
                      {videoFilesRemote.map((f, idx) => {
                        const uri = buildFileUrl(pncId, f);
                        const label = (f.original_name || f.name || `video_${idx}`).trim();
                        const fk = pncFileDeletingKey(r, f, idx);
                        return (
                          <ThemedView key={`${recordKey}_vid_${idx}`} style={styles.mediaBlock}>
                            <ThemedView style={styles.mediaBlockHeaderRow}>
                              <ThemedText style={styles.mediaBlockHeaderTitle} numberOfLines={1}>
                                {label}
                              </ThemedText>
                              <TouchableOpacity
                                style={styles.attachmentTrashBtnInline}
                                onPress={() => handleDeleteRecordAttachment(r, f, idx)}
                                disabled={deletingFileKey != null}
                                hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                              >
                                {deletingFileKey === fk ? (
                                  <ActivityIndicator size="small" color="#B00020" />
                                ) : (
                                  <Ionicons name="trash" size={20} color="#B00020" />
                                )}
                              </TouchableOpacity>
                            </ThemedView>
                            <PncVideoPlayer sourceUrl={uri} />
                          </ThemedView>
                        );
                      })}
                    </>
                  ) : null}

                  {documentFilesRemote.length > 0 ? (
                    <>
                      <ThemedText style={styles.mediaLabel}>Archivos</ThemedText>
                      {documentFilesRemote.map((f, idx) => {
                        const uri = buildFileUrl(pncId, f);
                        const label = (f.original_name || f.name || `archivo_${idx}`).trim();
                        const fk = pncFileDeletingKey(r, f, idx);
                        return (
                          <ThemedView key={`${recordKey}_doc_${idx}`} style={styles.fileRowDoc}>
                            <TouchableOpacity
                              style={styles.fileRowDocMain}
                              onPress={() => {
                                void (async () => {
                                  if (!uri) {
                                    Alert.alert('Error', 'URL inválida para descargar el archivo');
                                    return;
                                  }
                                  try {
                                    const result = await downloadAuthedUrlToDevice({
                                      url: uri,
                                      fallbackFileName: label,
                                      tempPrefix: 'pnc_file',
                                      refreshAccessToken,
                                      logout,
                                    });

                                    if (result.ok) {
                                      Alert.alert('Descarga', `Archivo guardado: ${result.fileName}`);
                                      return;
                                    }
                                    if (result.cancelled) {
                                      return;
                                    }
                                    Alert.alert('Error', result.message || 'No se pudo descargar el archivo');
                                  } catch (error) {
                                    const message =
                                      error instanceof Error ? error.message : 'No se pudo descargar el archivo';
                                    Alert.alert('Error', message);
                                  }
                                })();
                              }}
                            >
                              <ThemedText numberOfLines={1} style={styles.fileName}>
                                {label}
                              </ThemedText>
                              <Ionicons name="download-outline" size={18} color="#007AFF" />
                            </TouchableOpacity>
                            <TouchableOpacity
                              style={styles.attachmentTrashBtnInline}
                              onPress={() => handleDeleteRecordAttachment(r, f, idx)}
                              disabled={deletingFileKey != null}
                              hitSlop={{ top: 8, right: 8, bottom: 8, left: 8 }}
                            >
                              {deletingFileKey === fk ? (
                                <ActivityIndicator size="small" color="#B00020" />
                              ) : (
                                <Ionicons name="trash" size={20} color="#B00020" />
                              )}
                            </TouchableOpacity>
                          </ThemedView>
                        );
                      })}
                    </>
                  ) : null}
                </ThemedView>
              )}

              <ThemedView style={styles.actionsRow}>
                <TouchableOpacity style={[styles.actionBtn, styles.editBtn]} onPress={() => startEditing(r)} activeOpacity={0.85}>
                  <Ionicons name="pencil" size={18} color="#FFFFFF" />
                  <ThemedText style={styles.actionBtnText}>Editar</ThemedText>
                </TouchableOpacity>
                {!(r.id_local || String(r.id).startsWith('local-') || r.id === 0) && (
                  <TouchableOpacity
                    style={[styles.actionBtn, styles.changesButton]}
                    onPress={() => {
                      setCambiosTitle(`Cambios - PNC #${r.id}`);
                      fetchCambios('c_producto_no_conforme', Number(r.id));
                    }}
                    activeOpacity={0.85}
                  >
                    <Ionicons name="list-outline" size={18} color="#FFFFFF" />
                    <ThemedText style={styles.actionBtnText}>Cambios</ThemedText>
                  </TouchableOpacity>
                )}
                <TouchableOpacity
                  style={[styles.actionBtn, styles.deleteBtn, deletingRecordKey === recordKey && styles.buttonDisabled]}
                  onPress={() => handleDelete(r)}
                  activeOpacity={0.85}
                  disabled={deletingRecordKey != null}
                >
                  {deletingRecordKey === recordKey ? (
                    <ActivityIndicator size="small" color="#FFFFFF" />
                  ) : (
                    <>
                      <Ionicons name="trash" size={18} color="#FFFFFF" />
                      <ThemedText style={styles.actionBtnText}>Eliminar</ThemedText>
                    </>
                  )}
                </TouchableOpacity>
              </ThemedView>
            </ThemedView>
          );
        })}
      </ThemedView>
    );
  };

  return (
    <ThemedView style={styles.container}>
      <AppHeader title="Producto no conforme" onMenuPress={() => setIsMenuVisible(true)} />

      <ScrollView refreshControl={<RefreshControl refreshing={isPullRefreshing} onRefresh={onPullToSearch} {...HIDDEN_REFRESH_CONTROL_PROPS} />} style={styles.scrollView} contentContainerStyle={styles.scrollContent} keyboardShouldPersistTaps="handled">
        <ThemedView style={styles.content}>
          {error ? <ThemedText style={styles.errorText}>{error}</ThemedText> : null}

          <ThemedView style={styles.titleContainer}>
            <ThemedText type="title" style={styles.title}>
              <Ionicons name="alert-circle" size={22} color="#000000" /> Producto no conforme
            </ThemedText>
            <ThemedText style={styles.subtitle}>Registro con adjuntos y firmas (offline + sync)</ThemedText>
          </ThemedView>

          {!hasCurrentMarca ? (
            <ThemedView style={styles.emptyContainer}>
              <ThemedText style={styles.errorText}>
                No hay marca activa. Puede seleccionar la jerarquía manualmente en los filtros.
              </ThemedText>
            </ThemedView>
          ) : null}

          {!isCreating ? renderListFilters() : null}

          {!isCreating && !isLoading ? (
            <TouchableOpacity style={styles.createButton} onPress={startCreate} activeOpacity={0.85}>
              <ThemedText style={styles.createButtonText}>
                <Ionicons name="add" size={20} color="#FFFFFF" /> Nuevo registro
              </ThemedText>
            </TouchableOpacity>
          ) : null}

          {isCreating ? renderForm() : renderList()}
        </ThemedView>
      </ScrollView>

      <AppFooter />
      <SlideMenu isVisible={isMenuVisible} onClose={() => setIsMenuVisible(false)} onHomePress={() => navigation.navigate('Home')} currentRoute="NonConformingProduct" />

      {/* Modal firma dibujada */}
      <Modal visible={signatureModalVisible} transparent animationType="fade">
        <ThemedView style={styles.signatureOverlay}>
          <ThemedView style={styles.signatureContainer}>
            <ThemedText style={styles.signatureTitle}>Firma</ThemedText>
            <View style={styles.signaturePad}>
              <SignatureScreen
                key={signatureKey}
                ref={signatureRef}
                onOK={handleSignatureOK}
                webStyle={signatureWebStyle}
                autoClear={false}
                backgroundColor="transparent"
                descriptionText=""
              />
            </View>
            <ThemedView style={styles.signatureButtons}>
              <TouchableOpacity style={[styles.signatureActionBtn, styles.signatureCancel]} onPress={() => setSignatureModalVisible(false)} activeOpacity={0.85}>
                <ThemedText style={styles.signatureActionText}>Cerrar</ThemedText>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.signatureActionBtn, styles.signatureSave]} onPress={() => signatureRef.current?.readSignature?.()} activeOpacity={0.85}>
                <ThemedText style={styles.signatureActionText}>Guardar</ThemedText>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.signatureActionBtn, styles.signatureClear]} onPress={() => signatureRef.current?.clearSignature?.()} activeOpacity={0.85}>
                <ThemedText style={styles.signatureActionText}>Limpiar</ThemedText>
              </TouchableOpacity>
            </ThemedView>
          </ThemedView>
        </ThemedView>
      </Modal>

      <CambiosAppsModulesModal
        visible={isCambiosModalVisible}
        title={cambiosTitle}
        items={cambiosItems}
        onClose={closeCambiosModal}
      />

      <AudioPreviewModal
        visible={!!audioPreview}
        onClose={() => setAudioPreview(null)}
        sourceUri={audioPreview?.uri}
        label={audioPreview?.label}
      />

      {QRScannerComponent}

      <Modal
        visible={isPncCameraVisible}
        transparent={false}
        animationType="slide"
        onRequestClose={() => setIsPncCameraVisible(false)}
      >
        <View style={{ flex: 1, backgroundColor: '#000' }}>
          {pncCameraPermission?.granted ? (
            <CameraView ref={pncCameraRef} style={{ flex: 1 }} facing="back">
              <TouchableOpacity
                style={styles.cameraCloseButton}
                onPress={() => setIsPncCameraVisible(false)}
              >
                <Ionicons name="close" size={28} color="#fff" />
              </TouchableOpacity>
              <TouchableOpacity style={styles.cameraCaptureButton} onPress={capturePncPhoto}>
                <View style={styles.cameraCaptureButtonInner} />
              </TouchableOpacity>
            </CameraView>
          ) : (
            <View style={styles.cameraPermissionContainer}>
              <ThemedText style={styles.cameraPermissionText}>
                Se necesita permiso para usar la cámara
              </ThemedText>
              <TouchableOpacity
                style={styles.cameraPermissionBtn}
                onPress={requestPncCameraPermission}
              >
                <ThemedText style={styles.cameraPermissionBtnText}>Conceder permiso</ThemedText>
              </TouchableOpacity>
            </View>
          )}
        </View>
      </Modal>
    </ThemedView>
  );
}

// --- Media Players (igual a JobManualsScreen) ---
function PncAudioPlayer({ sourceUrl }: { sourceUrl: string }) {
  const player = useAudioPlayer(sourceUrl);
  const status = useAudioPlayerStatus(player);
  const [isPlaying, setIsPlaying] = useState(false);

  const duration = status.duration ?? 0;
  const position = status.currentTime ?? 0;

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = Math.floor(seconds % 60);
    return `${mins.toString().padStart(2, '0')}:${secs.toString().padStart(2, '0')}`;
  };

  const togglePlayPause = () => {
    if (!player) return;
    try {
      if (!isPlaying) {
        player.play();
        setIsPlaying(true);
      } else {
        player.pause();
        setIsPlaying(false);
      }
    } catch (e) {
      console.error('Error controlling audio player (PNC):', e);
    }
  };

  const resetAudio = () => {
    if (!player) return;
    try {
      player.seekTo(0);
      player.pause();
      setIsPlaying(false);
    } catch (e) {
      console.error('Error resetting audio player (PNC):', e);
    }
  };

  useEffect(() => {
    if (!status.playing && isPlaying && position >= duration && duration > 0) {
      setIsPlaying(false);
    }
  }, [status.playing, position, duration, isPlaying]);

  useEffect(() => {
    if (status.playing !== isPlaying) {
      setIsPlaying(status.playing);
    }
  }, [status.playing]);

  return (
    <ThemedView style={styles.audioPlayer}>
      <TouchableOpacity style={styles.playButton} onPress={togglePlayPause}>
        <Ionicons name={isPlaying ? 'pause' : 'play'} size={24} color="#007AFF" />
      </TouchableOpacity>
      <ThemedText style={styles.audioTime}>
        {formatTime(position)} / {formatTime(duration)}
      </ThemedText>
      <TouchableOpacity style={styles.resetAudioButton} onPress={resetAudio}>
        <Ionicons name="refresh" size={22} color="#FFFFFF" />
      </TouchableOpacity>
    </ThemedView>
  );
}

function PncVideoPlayer({ sourceUrl }: { sourceUrl: string }) {
  const player = useVideoPlayer(sourceUrl);
  const maxContainerWidth = Dimensions.get('window').width - 64;

  return (
    <View
      style={{
        marginBottom: 8,
        overflow: 'hidden',
        borderRadius: 8,
        backgroundColor: '#000000',
        width: maxContainerWidth,
        maxWidth: '100%',
        alignSelf: 'center',
        position: 'relative',
      }}
    >
      <VideoView
        player={player}
        style={{
          width: '100%',
          aspectRatio: 16 / 9,
          backgroundColor: '#000000',
        }}
        contentFit="contain"
        nativeControls={true}
        allowsFullscreen={false}
        allowsPictureInPicture={false}
      />
      <FullscreenVideoButton uri={sourceUrl} />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  scrollView: { flex: 1 },
  scrollContent: { padding: 16 },
  content: { gap: 12 },

  titleContainer: { gap: 4, marginBottom: 6, alignItems: 'center', borderBottomWidth: 1, borderBottomColor: '#E0E0E0', paddingBottom: 16 },
  title: { color: '#000000', fontSize: 22, fontWeight: 'bold' },
  subtitle: { color: '#666666' },

  emptyContainer: { paddingVertical: 12 },

  createButton: {
    backgroundColor: '#007AFF',
    paddingVertical: 12,
    borderRadius: 8,
    alignItems: 'center',
    marginBottom: 16,
  },
  createButtonText: { color: '#FFFFFF', fontWeight: '700' },

  formCard: { backgroundColor: '#FFFFFF', borderRadius: 8, padding: 16, marginBottom: 12, shadowColor: '#000', shadowOffset: { width: 0, height: 2 }, shadowOpacity: 0.08, shadowRadius: 4, elevation: 2 },
  formTitle: { fontSize: 18, fontWeight: '700', color: '#000000', marginBottom: 8 },

  inlineLoading: { flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 8 },
  inlineLoadingText: { color: '#666666' },

  sectionTitle: { fontSize: 16, fontWeight: '700', color: '#000000', marginTop: 8, marginBottom: 6 },
  label: { fontSize: 14, fontWeight: '600', color: '#000000', marginTop: 10, marginBottom: 6 },

  pickerWrapper: { borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 10, overflow: 'hidden', backgroundColor: '#FFFFFF' },
  picker: { backgroundColor: '#FFFFFF' },

  input: { borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 10, padding: 12, color: '#000000', backgroundColor: '#FFFFFF' },
  textArea: { minHeight: 90, textAlignVertical: 'top' as any },

  dateButton: {
    borderWidth: 1,
    borderColor: '#E0E0E0',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 12,
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    backgroundColor: '#FFFFFF',
  },
  dateButtonText: { color: '#000000', fontWeight: '600' },

  signaturePreview: { height: 140, borderRadius: 10, borderWidth: 1, borderColor: '#E0E0E0', marginBottom: 10 },
  signatureButton: { flexDirection: 'row', gap: 10, alignItems: 'center', paddingVertical: 10 },
  signatureButtonText: { color: '#007AFF', fontWeight: '700' },

  fileIconButtonsRow: { flexDirection: 'row', gap: 10, marginTop: 6 },
  fileIconButton: { width: 42, height: 42, borderRadius: 12, borderWidth: 1, borderColor: '#E0E0E0', alignItems: 'center', justifyContent: 'center', backgroundColor: '#FFFFFF' },

  filesList: { marginTop: 10, gap: 8 },
  fileRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 6 },
  fileRowTall: { alignItems: 'flex-start' },
  fileRowTallIcon: { marginTop: 2 },
  fileNameCol: { flex: 1, minWidth: 0 },
  fileFormName: { color: '#000000', fontWeight: '500' },
  fileNameHint: { fontSize: 12, color: '#888888', marginTop: 2, lineHeight: 16 },
  filePreviewImage: { width: 44, height: 44, borderRadius: 8, backgroundColor: '#F2F2F2' },
  fileName: { flex: 1, color: '#000000' },

  formGroup: { marginBottom: 16 },
  formLabel: { fontSize: 14, fontWeight: '600', marginBottom: 8, color: '#333' },
  signatureButtonsRow: { flexDirection: 'row', gap: 10, marginTop: 4 },
  signatureButtonPrimary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#007AFF',
    gap: 8,
    flex: 1,
  },
  signatureButtonPrimaryText: { color: '#FFFFFF', fontSize: 14, fontWeight: '600' },
  signatureBlueButton: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: '#007AFF', paddingVertical: 10, paddingHorizontal: 12, borderRadius: 10, flex: 1, justifyContent: 'center' },
  signatureBlueButtonText: { color: '#FFFFFF', fontWeight: '700' },
  signatureDisabled: { opacity: 0.6 },
  signatureInfo: {
    backgroundColor: '#F5F5F5',
    borderRadius: 8,
    padding: 10,
    marginTop: 8,
  },
  signatureInfoTitle: { fontSize: 14, fontWeight: 'bold', marginBottom: 4 },
  signatureInfoText: { fontSize: 12, marginBottom: 2 },
  firmaInfoBox: { marginTop: 10, padding: 12, borderRadius: 10, backgroundColor: '#F5F9FF', borderWidth: 1, borderColor: '#D7E8FF' },
  firmaInfoText: { color: '#000000' },
  helpText: { color: '#666666' },

  actionButtons: { flexDirection: 'row', justifyContent: 'space-between', marginTop: 16, gap: 12 },
  actionButton: { flex: 1, paddingVertical: 12, borderRadius: 10, alignItems: 'center', justifyContent: 'center' },
  cancelButton: { backgroundColor: '#FF3B30' },
  saveButton: { backgroundColor: '#34C759' },
  buttonDisabled: {
    opacity: 0.6,
  },
  responseContainer: {
    padding: 12,
    borderRadius: 6,
    marginBottom: 12,
  },
  responseSuccess: {
    backgroundColor: '#D4EDDA',
    borderWidth: 1,
    borderColor: '#C3E6CB',
  },
  responseError: {
    backgroundColor: '#F8D7DA',
    borderWidth: 1,
    borderColor: '#F5C6CB',
  },
  responseText: {
    fontSize: 14,
    fontWeight: '600',
  },

  // Lista (tarjetas estilo MutuosAcuerdosScreen)
  listContainer: { gap: 12 },

  card: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 16,
    marginBottom: 12,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.08,
    shadowRadius: 4,
    elevation: 2,
  },
  cardTitle: { fontSize: 16, fontWeight: '800', color: '#000000', marginBottom: 10 },
  cardLine: { marginBottom: 6 },
  cardLabel: { fontWeight: '800', color: '#000000' },
  cardValue: { color: '#000000' },
  detailText: { color: '#000000', marginBottom: 8 },


  collapseButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    marginTop: 8,
    backgroundColor: '#FAFAFA',
  },
  collapseButtonText: { color: '#007AFF', fontWeight: '800' },
  collapseContent: { marginTop: 12 },

  actionsRow: { flexDirection: 'row', gap: 12, marginTop: 14 },
  actionBtn: { flex: 1, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: 10 },
  editBtn: { backgroundColor: '#007AFF' },
  changesButton: { backgroundColor: '#5856D6', flex: 1, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', paddingVertical: 12, borderRadius: 10, gap: 8 },
  deleteBtn: { backgroundColor: '#FF3B30' },
  actionBtnText: { color: '#FFFFFF', fontWeight: '800' },
  overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', alignItems: 'center', padding: 20 },
  floatModalCardMovimientos: { backgroundColor: '#FFFFFF', borderRadius: 12, width: '100%', maxWidth: 500, maxHeight: '80%', borderWidth: 1, borderColor: '#E0E0E0', overflow: 'hidden' },
  floatModalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', padding: 16, backgroundColor: '#fff', borderBottomWidth: 1, borderBottomColor: '#E0E0E0' },
  modalTitle: { fontSize: 16, fontWeight: '800', color: '#000' },
  cambioCollapsableMain: { width: '100%', marginBottom: 10, backgroundColor: '#fff', borderRadius: 6, borderWidth: 1, borderColor: '#E0E0E0', overflow: 'hidden' },
  cambioCollapsableHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 10, backgroundColor: '#F8F9FA' },
  cambioCollapsableTitle: { fontSize: 14, fontWeight: '600', color: '#007AFF', flex: 1 },
  cambioCollapsableContent: { padding: 12, gap: 8, backgroundColor: '#F8F9FA' },
  changeDescription: { fontSize: 14, lineHeight: 20, color: '#666', marginBottom: 8 },
  changeDescriptionContainer: { marginBottom: 8 },
  cambioSignatureImage: { marginTop: 6, height: 80, width: 160, backgroundColor: '#f0f0f0', borderRadius: 4 },
  filterGroupSearch: { marginBottom: 12 },
  listFilterCard: {
    backgroundColor: '#FFFFFF',
    borderRadius: 8,
    padding: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: '#E0E0E0',
  },
  listFilterHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 4,
  },
  filterToggleButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flex: 1,
  },
  filterToggleText: { color: '#007AFF', fontWeight: '700', fontSize: 15 },
  resetFiltersButton: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  resetFiltersText: { color: '#FF3B30', fontWeight: '600', fontSize: 13 },
  filterContent: { gap: 4 },
  filterGroup: { marginBottom: 10 },
  filterLabel: { fontSize: 14, fontWeight: '600', color: '#333', marginBottom: 4 },

  // Media (audio/video) similar a JobManualsScreen
  mediaBlock: {
    backgroundColor: '#FFF',
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#E0E0E0',
    padding: 12,
    marginTop: 10,
  },
  mediaLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: '#000000',
    marginBottom: 8,
  },
  removeMediaBtn: {
    marginTop: 8,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  removeMediaText: {
    color: '#FF3B30',
    fontWeight: '700',
  },
  audioPlayer: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: '#FFF',
    padding: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#DDD',
  },
  playButton: { padding: 8 },
  audioTime: {
    fontSize: 14,
    fontWeight: '500',
    color: '#007AFF',
    flex: 1,
  },
  resetAudioButton: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
    borderRadius: 8,
    backgroundColor: '#007AFF',
  },

  imagesList: {
    marginTop: 8,
    gap: 12,
    marginBottom: 10,
  },
  imageWideWrap: {
    position: 'relative',
    width: '100%',
    borderRadius: 12,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: '#E0E0E0',
    backgroundColor: '#F2F2F2',
  },
  attachmentTrashBtn: {
    position: 'absolute',
    top: 8,
    right: 8,
    zIndex: 2,
    padding: 4,
    backgroundColor: 'rgba(255,255,255,0.9)',
    borderRadius: 8,
  },
  attachmentTrashBtnInline: {
    padding: 4,
    marginLeft: 8,
  },
  mediaBlockHeaderRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: 8,
    gap: 8,
  },
  mediaBlockHeaderTitle: {
    flex: 1,
    minWidth: 0,
    fontSize: 14,
    fontWeight: '600',
    color: '#000000',
  },
  fileRowDoc: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 6,
    gap: 8,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: '#E0E0E0',
  },
  fileRowDocMain: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  imageWide: {
    width: '100%',
    height: 220,
    backgroundColor: '#F2F2F2',
  },

  centerContainer: { paddingVertical: 30, alignItems: 'center', justifyContent: 'center' },
  loadingText: { marginTop: 12, color: '#666666' },
  errorText: { color: '#FF3B30', fontWeight: '700' },
  emptyText: { color: '#666666' },

  signatureOverlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.6)', justifyContent: 'center', padding: 16 },
  signatureContainer: { backgroundColor: '#FFFFFF', borderRadius: 12, padding: 12 },
  signatureTitle: { fontSize: 16, fontWeight: '800', color: '#000000', marginBottom: 10 },
  signaturePad: { height: 280, borderWidth: 1, borderColor: '#E0E0E0', borderRadius: 10, overflow: 'hidden' },
  signatureButtons: { flexDirection: 'row', gap: 10, marginTop: 12 },
  signatureActionBtn: { flex: 1, paddingVertical: 10, borderRadius: 10, alignItems: 'center' },
  signatureCancel: { backgroundColor: '#CCCCCC' },
  signatureSave: { backgroundColor: '#34C759' },
  signatureClear: { backgroundColor: '#607D8B' },
  signatureActionText: { color: '#FFFFFF', fontWeight: '800' },

  cameraCloseButton: {
    position: 'absolute',
    top: 50,
    left: 20,
    backgroundColor: 'rgba(0,0,0,0.5)',
    borderRadius: 20,
    padding: 8,
  },
  cameraCaptureButton: {
    position: 'absolute',
    bottom: 40,
    alignSelf: 'center',
    width: 70,
    height: 70,
    borderRadius: 35,
    backgroundColor: 'rgba(255,255,255,0.3)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  cameraCaptureButtonInner: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: '#fff',
  },
  cameraPermissionContainer: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
    padding: 20,
    backgroundColor: '#000',
  },
  cameraPermissionText: {
    color: '#fff',
    fontSize: 16,
    textAlign: 'center',
    marginBottom: 16,
  },
  cameraPermissionBtn: {
    backgroundColor: '#007AFF',
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
  },
  cameraPermissionBtnText: {
    color: '#fff',
    fontWeight: '600',
  },
});


