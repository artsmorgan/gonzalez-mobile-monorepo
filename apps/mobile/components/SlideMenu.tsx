import { apiServer } from '../utils/apiServer';
import { ThemedText } from './ThemedText';
import { ThemedView } from './ThemedView';
import { useAuth } from '../contexts/AuthContext';
import React from 'react';
import { ActivityIndicator, Alert, Animated, Dimensions, Modal, StyleSheet, TouchableOpacity, ScrollView } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { RootStackParamList } from '../App';
import AsyncStorage from '@react-native-async-storage/async-storage';
import Ionicons from '@expo/vector-icons/build/Ionicons';
import { eventBus } from '../hooks/eventBus';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { CURRENT_MARCA_UPDATED_EVENT } from '@/hooks/pushNotificationsService';
import { getGuardifySnapshot, subscribeGuardify } from '@/hooks/guardifyClient';
import { menuContext, screenVisible } from '@/hooks/guardifyMenu';
import {
  MODULES_RELEASE_UPDATED_EVENT,
  readModulesReleaseFromStorage,
} from '@/hooks/getModulesRelease';

type NavigationProp = NativeStackNavigationProp<RootStackParamList>;

interface SlideMenuProps {
  isVisible: boolean;
  onClose: () => void;
  onHomePress: () => void;
  onProfilePress?: () => void;
  currentRoute?: string;
}

interface Action {
  nombre: string;
  validate: boolean;
}

interface Permission {
  nombre: string;
  actions: Action[];
}

const { width: SCREEN_WIDTH } = Dimensions.get('window');
const MENU_WIDTH = SCREEN_WIDTH * 0.75;

export default function SlideMenu({ isVisible, onClose, onHomePress, onProfilePress, currentRoute }: SlideMenuProps) {
  const navigation = useNavigation<NavigationProp>();
  const { employee, logout, accessToken, refreshAccessToken } = useAuth();
  // Con la pantalla de borde a borde la barra de navegación del dispositivo se dibuja encima: el botón de cerrar sesión sube ese margen.
  const insets = useSafeAreaInsets();
  const slideAnim = React.useRef(new Animated.Value(MENU_WIDTH)).current;
  const [shouldRender, setShouldRender] = React.useState(false);
  const [isLoggingOut, setIsLoggingOut] = React.useState(false);
  const [role, setRole] = React.useState<string | null>(null);
  const [division, setDivision] = React.useState<string | null>(null);
  const [hasCurrentMarca, setHasCurrentMarca] = React.useState<boolean>(false);
  const [modulesRelease, setModulesRelease] = React.useState<any[]>([]);
  const [modulesReleaseReady, setModulesReleaseReady] = React.useState(false);
  const [currentMarca, setCurrentMarca] = React.useState<any | null>(null);
  const [isUserSuperAdmin, setIsUserSuperAdmin] = React.useState<boolean>(false);
  const [expandedSections, setExpandedSections] = React.useState<{ [key: string]: boolean }>({});
  const [permissions, setPermissions] = React.useState<Permission[]>([{ nombre: 'Acciones', actions: [] }]);
  const [hasLunchTime, setHasLunchTime] = React.useState<boolean>(false);
  const [isDev, setIsDev] = React.useState<boolean>(false);
  // Fase 2 de roles: con sesión de Guardify, el rol y las condiciones de cada pantalla vienen de Guardify (ver hooks/guardifyMenu.ts).
  const guardify = React.useSyncExternalStore(subscribeGuardify, getGuardifySnapshot);

  const applyMarcaSnapshot = React.useCallback((marcaData: any | null) => {
    if (!marcaData || typeof marcaData !== 'object') {
      setRole(null);
      setDivision(null);
      setHasCurrentMarca(false);
      setCurrentMarca(null);
      setHasLunchTime(false);
      return;
    }

    setHasCurrentMarca(true);
    setCurrentMarca(marcaData);
    setRole(marcaData?.roleDivision?.role?.nombre ?? marcaData?.role_division?.role?.nombre ?? null);
    setDivision(
      marcaData?.roleDivision?.division?.nombre ?? marcaData?.role_division?.division?.nombre ?? null
    );
  }, []);

  const applyModulesReleaseSnapshot = React.useCallback((modules: any[]) => {
    setModulesRelease(Array.isArray(modules) ? modules : []);
    setModulesReleaseReady(true);
  }, []);

  const reloadModulesReleaseFromStorage = React.useCallback(async () => {
    const modules = await readModulesReleaseFromStorage();
    applyModulesReleaseSnapshot(modules);
  }, [applyModulesReleaseSnapshot]);

  const loadCurrentMarcaFromStorage = React.useCallback(async () => {
    try {
      const currentMarcaRaw = await AsyncStorage.getItem('current_marca');
      if (!currentMarcaRaw || currentMarcaRaw.trim() === '') {
        applyMarcaSnapshot(null);
        return;
      }

      const currentMarcaData = JSON.parse(currentMarcaRaw);
      applyMarcaSnapshot(currentMarcaData);

      const lunchTime = await AsyncStorage.getItem('lunch_time_config');
      if (lunchTime) {
        try {
          const lunchTimeData = JSON.parse(lunchTime);
          setHasLunchTime(Boolean(lunchTimeData.tiene_almuerzo));
        } catch {
          setHasLunchTime(false);
        }
      } else {
        setHasLunchTime(false);
      }
    } catch (error) {
      console.error('Error loading current_marca for SlideMenu:', error);
      applyMarcaSnapshot(null);
    }
  }, [applyMarcaSnapshot]);

  React.useEffect(() => {
    const onMarcaUpdated = (marca?: unknown) => {
      if (marca && typeof marca === 'object') {
        applyMarcaSnapshot(marca as any);
      } else {
        void loadCurrentMarcaFromStorage();
      }
    };

    const onModulesReleaseUpdated = (modules?: unknown) => {
      if (Array.isArray(modules)) {
        applyModulesReleaseSnapshot(modules);
        return;
      }
      void reloadModulesReleaseFromStorage();
    };

    eventBus.on(CURRENT_MARCA_UPDATED_EVENT, onMarcaUpdated);
    eventBus.on(MODULES_RELEASE_UPDATED_EVENT, onModulesReleaseUpdated);

    return () => {
      eventBus.off(CURRENT_MARCA_UPDATED_EVENT, onMarcaUpdated);
      eventBus.off(MODULES_RELEASE_UPDATED_EVENT, onModulesReleaseUpdated);
    };
  }, [
    applyMarcaSnapshot,
    applyModulesReleaseSnapshot,
    loadCurrentMarcaFromStorage,
    reloadModulesReleaseFromStorage,
  ]);

  React.useEffect(() => {
    if (isVisible) {
      setShouldRender(true);
      Animated.timing(slideAnim, {
        toValue: 0,
        duration: 300,
        useNativeDriver: true,
      }).start();
      setModulesReleaseReady(false);
      void loadCurrentMarcaFromStorage();
      void reloadModulesReleaseFromStorage();
      setIsUserSuperAdmin(employee?.isSuperAdmin || false);
    } else {
      Animated.timing(slideAnim, {
        toValue: MENU_WIDTH,
        duration: 300,
        useNativeDriver: true,
      }).start(() => {
        setShouldRender(false);
        setModulesReleaseReady(false);
      });
    }
    //fetchPermissions();
  }, [isVisible, slideAnim, employee?.isSuperAdmin, loadCurrentMarcaFromStorage, reloadModulesReleaseFromStorage]);

  const handleLogout = () => {
    Alert.alert(
      'Cerrar Sesión',
      '¿Estás seguro de que deseas cerrar sesión?',
      [
        {
          text: 'Cancelar',
          style: 'cancel',
        },
        {
          text: 'Cerrar Sesión',
          style: 'destructive',
          onPress: async () => {
            setIsLoggingOut(true);
            onClose();
            try {
              const result = await logout({ force: true, reason: 'la persona cerró sesión' });
              if (result && result.status) {
                // Show success message
                Alert.alert(
                  'Éxito',
                  result.message || 'Sesión cerrada correctamente',
                  [{ text: 'OK' }]
                );
              }
            } catch (error) {
              console.error('Logout error:', error);
              Alert.alert(
                'Error',
                'Ocurrió un error al cerrar sesión',
                [{ text: 'OK' }]
              );
            } finally {
              setIsLoggingOut(false);
            }
          },
        },
      ],
      { cancelable: true }
    );
  };

  const fetchPermissions = async () => {
    const apiUrl = apiServer();
    if (!apiUrl) {
      throw new Error('Server URL not configured');
    }

    let token = await AsyncStorage.getItem('access_token');

    // Try to refresh token if we don't have one
    if (!token) {
      const refreshed = await refreshAccessToken();
      if (!refreshed) {
        throw new Error('No valid authentication token');
      }
      token = await AsyncStorage.getItem('access_token');
    }

    // El id del empleado actual
    const employeeId = employee?.id;
    const response = await fetch(`${apiUrl}/api/check-permissions?id=${employeeId}&actions=contratos`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
    });

    if (response.status === 401 || response.status === 403) {
      // Token might be expired, try to refresh
      const refreshed = await refreshAccessToken();
      if (refreshed) {
        // Retry the request with the new token
        return fetchPermissions();
      } else {
        // If refresh fails, logout the user
        Alert.alert('4', 'Sesión expirada. Por favor inicie sesión nuevamente.');
        await logout();
      }
    }

    if (!response.ok) {
      throw new Error(`HTTP error! status: ${response.status}`);
    }
    const data = await response.json();

    setPermissions(data.filter((permission: Permission) => permission.nombre == 'acciones')[0]);
  };

  const handleProfilePress = () => {
    onClose();
    if (onProfilePress) {
      onProfilePress();
    } else {
      navigation.navigate('EmployeeProfile');
    }
  };

  const handleHomePress = () => {
    onClose();
    onHomePress();
  };

  const toggleSection = (sectionName: string) => {
    setExpandedSections(prev => ({
      ...prev,
      [sectionName]: !prev[sectionName]
    }));
  };

  const handleRolesPress = () => {
    onClose();
    navigation.navigate('Roles');
  };

  const handleRulesPress = () => {
    onClose();
    navigation.navigate('Rules');
  };

  const handleLunchTimePress = () => {
    onClose();
    navigation.navigate('LunchTime');
  };

  const handleDigitalSignaturePress = () => {
    onClose();
    navigation.navigate('DigitalSignature');
  };

  const handleTrasladoPlazasPress = () => {
    onClose();
    navigation.navigate('TrasladoPlazas');
  };

  const handleMarcarIngresoSalidaPress = () => {
    onClose();
    navigation.navigate('MarcarIngresoSalida');
  };

  const handleNotesPress = () => {
    onClose();
    navigation.navigate('Notes');
  };

  const handleActivitiesPress = () => {
    onClose();
    navigation.navigate('Activities');
  };

  const handleVehiclesPress = () => {
    onClose();
    navigation.navigate('Vehicles');
  };

  const handleVisitorsPress = () => {
    onClose();
    navigation.navigate('Visitors');
  };

  const handleReportesPress = () => {
    onClose();
    navigation.navigate('Reportes');
  };

  const handleEvaluationsPress = () => {
    onClose();
    navigation.navigate('StaffEvaluations');
  };

  const handleIncidentsPress = () => {
    onClose();
    navigation.navigate('Incidents');
  };

  const handleMutuosAcuerdosPress = () => {
    onClose();
    navigation.navigate('MutuosAcuerdos');
  };

  const handleBitacoraVehiculosDetenidosPress = () => {
    onClose();
    navigation.navigate('BitacoraVehiculosDetenidos');
  };

  const handleLlavesPress = () => {
    onClose();
    navigation.navigate('Llaves');
  };

  const handleMantenimientoEquipoPress = () => {
    onClose();
    navigation.navigate('MantenimientoEquipo');
  };

  const handleApreciacionVulnerabilidadPress = () => {
    onClose();
    navigation.navigate('ApreciacionVulnerabilidad');
  };

  const handleDocumentosEntregadosPress = () => {
    onClose();
    navigation.navigate('DocumentosEntregados');
  };

  const handleSurveysPress = () => {
    onClose();
    navigation.navigate('SatisfactionSurveys');
  };

  const handleTrainingsPress = () => {
    onClose();
    navigation.navigate('Trainings');
  };

  const handleVoiceNotesPress = () => {
    onClose();
    navigation.navigate('VoiceNotes');
  };

  const handleJobManualsPress = () => {
    onClose();
    navigation.navigate('JobManuals');
  };

  const handleComplaintsMasterPress = () => {
    onClose();
    navigation.navigate('ComplaintsMaster');
  };

  const handleNonConformingProductPress = () => {
    onClose();
    navigation.navigate('NonConformingProduct');
  };

  const handleCorporateVehiclesPress = () => {
    onClose();
    navigation.navigate('CorporateVehicles');
  };

  const handleInductionTourRecordPress = () => {
    onClose();
    navigation.navigate('InductionTourRecord');
  };

  const handleGeneralInductionRegisterPress = () => {
    onClose();
    navigation.navigate('GeneralInductionRegister');
  };

  const handlePhysicalMinuteAgendaPress = () => {
    onClose();
    navigation.navigate('PhysicalMinuteAgenda');
  };

  const handleChecklistSupervisionPress = () => {
    onClose();
    navigation.navigate('ChecklistSupervision');
  };

  const handlePermitRequestPress = () => {
    onClose();
    navigation.navigate('PermitRequest');
  };

  const handleVacationRequestPress = () => {
    onClose();
    navigation.navigate('VacationRequest');
  };

  const handleAttendanceControlPress = () => {
    onClose();
    navigation.navigate('AttendanceControl');
  };

  const handleOpeningClosingPositionPress = () => {
    onClose();
    navigation.navigate('OpeningClosingPosition');
  };

  const handleActaEntregaProductosPress = () => {
    onClose();
    navigation.navigate('ActaEntregaProductos');
  };

  const handleEntregaPuestosPress = () => {
    onClose();
    navigation.navigate('EntregaPuestos');
  };

  const handlePuestoUbicacionPress = () => {
    onClose();
    navigation.navigate('PuestoUbicacion');
  };

  const handleMisPuestosPress = () => {
    onClose();
    navigation.navigate('MisPuestos');
  };

  const handleJerarquiaPress = () => {
    onClose();
    navigation.navigate('Jerarquia');
  };

  const handleNomencladoresPress = () => {
    onClose();
    navigation.navigate('Nomencladores');
  };

  const handleModuleVisibilityPress = () => {
    onClose();
    navigation.navigate('ModuleVisibility');
  };

  const handleSuperAdminsPress = () => {
    onClose();
    navigation.navigate('SuperAdmins');
  };

  const isActiveRoute = (route: string) => {
    return currentRoute === route;
  };

  const hasPermissionRole = (roles: string[]) => {
    //return true;
    // roles será un array de strings con los nombres de los roles que tendrán permitidos y el sistema deberá verificar si la variable role está en el array de roles
    return roles.some((roleArray: string) => role === roleArray);
  };

  const hasPermissionDivision = (divisions: string[]) => {
    //return true;
    // divisions será un array de strings con los nombres de las divisiones que tendrán permitidos y el sistema deberá verificar si la variable division está en el array de divisions
    return divisions.some((divisionArray: string) => division === divisionArray);
  };

  const hasActiveCurrentMarca = (roles: string[]) => {
    //return true;
    const isRole = roles.some((roleArray: string) => role === roleArray);
    if (!isRole) {
      return true;
    }
    return hasCurrentMarca;
  };

  /** Entrega de Puestos: solo visible si la marca actual tiene entrada digitada y aún no tiene salida digitada. */
  const hasMarcaEntradaSinSalida = () => {
    if (!currentMarca) return false;
    return currentMarca.hora_entrada_digitada != null && currentMarca.hora_salida_digitada == null;
  };

  if (!shouldRender) {
    return null;
  }

  const getActionIcon = (action: string, isActive: boolean) => {
    switch (action.toLowerCase()) {
      case 'home': return <Ionicons name="home-sharp" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'profile': return <Ionicons name="person" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'lunch-time': return <Ionicons name="hourglass" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'digital-signature': return <Ionicons name="finger-print" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'marcar-ingreso-salida': return <Ionicons name="time" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'notes': return <Ionicons name="document" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'activities': return <Ionicons name="list" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'vehicles': return <Ionicons name="car" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'visitors': return <Ionicons name="people" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'staffevaluations': return <Ionicons name="clipboard" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'incidents': return <Ionicons name="warning" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'mutuos-acuerdos': return <Ionicons name="document-text" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'non-conforming-product': return <Ionicons name="alert-circle" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'corporate-vehicles': return <Ionicons name="bus" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'bitacora-vehiculos-detenidos': return <Ionicons name="build" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'llaves': return <Ionicons name="key" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'mantenimiento-equipo': return <Ionicons name="construct" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'entrega-puestos': return <Ionicons name="briefcase" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'documentos-entregados': return <Ionicons name="file-tray-full" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'apreciacion-vulnerabilidad': return <Ionicons name="shield-checkmark" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'surveys': return <Ionicons name="mail" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'trainings': return <Ionicons name="school" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'voice-notes': return <Ionicons name="mic" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'job-manuals': return <Ionicons name="book" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'complaints-master': return <Ionicons name="chatbubbles" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'induction-tour-record': return <Ionicons name="document-text" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'general-induction-register': return <Ionicons name="document-text" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'attendance-control': return <Ionicons name="people" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'permit-request': return <Ionicons name="document-text" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'vacation-request': return <Ionicons name="sunny" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'opening-closing-position': return <Ionicons name="business" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'acta-entrega-productos': return <Ionicons name="clipboard" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'physical-minute-agenda': return <Ionicons name="document-text" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'checklist-supervision': return <Ionicons name="checkmark-circle" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'puesto-ubicacion': return <Ionicons name="location" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'mis-puestos': return <Ionicons name="business" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'jerarquia': return <Ionicons name="git-network" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'nomencladores': return <Ionicons name="albums" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'module-visibility': return <Ionicons name="eye" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'super-admins': return <Ionicons name="shield-checkmark" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'traslado-plazas': return <Ionicons name="swap-horizontal" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'reportes': return <Ionicons name="bar-chart" size={20} color={isActive ? '#007AFF' : '#000000'} />;
      case 'logout': return <Ionicons name="log-out" size={20} color={isActive ? '#007AFF' : '#ffffff'} />;
    }
  };

  const releaseAction = (module: string) => {

    if (employee && employee.isSuperAdmin) {
      //setIsUserSuperAdmin(true);
      return true;
    }

    if (!modulesReleaseReady) {
      return true;
    }

    const moduleFind = modulesRelease.find((m: any) => m.module_name === module);
    if (moduleFind) {
      //return true;
      return moduleFind.is_visible;
    }
    return false;
  }

  /**
   * ¿Se muestra la pantalla? `legacy` es la regla de siempre (rol, división y marca de la app). Con sesión de Guardify para esta persona
   * mandan su rol y las condiciones de Guardify; la liberación del módulo (`checkRelease`) y `extra` aplican igual.
   */
  const canSee = (name: string, legacy: boolean, opts: { checkRelease?: boolean; extra?: boolean } = {}) =>
    screenVisible(name, {
      access: guardify.access,
      cedula: employee?.cedula,
      legacy,
      context: menuContext({ hasCurrentMarca, division }),
      released: opts.checkRelease === false ? undefined : releaseAction(name),
      extra: opts.extra,
    });

  return (
    <>
      {/* Overlay */}
      <TouchableOpacity
        style={styles.overlay}
        activeOpacity={1}
        onPress={onClose}
      />

      {/* Slide Menu */}
      <Animated.View
        style={[
          styles.menuContainer,
          { transform: [{ translateX: slideAnim }] }
        ]}
      >
        <ThemedView style={styles.menu}>
          {/* Header Section */}
          <ThemedView style={styles.headerSection}>
            <ThemedText type="title" style={styles.appTitle}>
              MonitoreApp
            </ThemedText>
            {employee && (
              <ThemedView style={styles.userInfo}>
                <ThemedText style={styles.userName}>{employee.name}</ThemedText>
                <ThemedText style={styles.userEmail}>{employee.email}</ThemedText>
              </ThemedView>
            )}
          </ThemedView>

          {/* Menu Options */}
          <ScrollView style={styles.menuOptions} contentContainerStyle={styles.menuOptionsContent}>
            {/* Basic Menu Items */}
            <TouchableOpacity
              style={[
                styles.menuItem,
                isActiveRoute('home') && styles.activeMenuItem
              ]}
              onPress={handleHomePress}
            >
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('home') && styles.activeMenuItemText
                ]}
              >
                {getActionIcon('home', isActiveRoute('home'))}
              </ThemedText>
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('home') && styles.activeMenuItemText
                ]}
              >
                Inicio
              </ThemedText>
            </TouchableOpacity>

            <TouchableOpacity
              style={[
                styles.menuItem,
                isActiveRoute('EmployeeProfile') && styles.activeMenuItem
              ]}
              onPress={handleProfilePress}
            >
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('EmployeeProfile') && styles.activeMenuItemText
                ]}
              >
                {getActionIcon('profile', isActiveRoute('EmployeeProfile'))}
              </ThemedText>
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('EmployeeProfile') && styles.activeMenuItemText
                ]}
              >
                Perfil de Usuario
              </ThemedText>
            </TouchableOpacity>

            {canSee('marcar-ingreso-salida', true, { checkRelease: false }) && (
            <TouchableOpacity
              style={[
                styles.menuItem,
                isActiveRoute('marcar-ingreso-salida') && styles.activeMenuItem
              ]}
              onPress={handleMarcarIngresoSalidaPress}
            >
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('marcar-ingreso-salida') && styles.activeMenuItemText
                ]}
              >
                {getActionIcon('marcar-ingreso-salida', isActiveRoute('marcar-ingreso-salida'))}
              </ThemedText>
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('marcar-ingreso-salida') && styles.activeMenuItemText
                ]}
              >
                Marcar Ingreso/Salida
              </ThemedText>
            </TouchableOpacity>
            )}

            {canSee('digital-signature', true, { checkRelease: false }) && (
            <TouchableOpacity
              style={[
                styles.menuItem,
                isActiveRoute('digital-signature') && styles.activeMenuItem
              ]}
              onPress={handleDigitalSignaturePress}
            >
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('digital-signature') && styles.activeMenuItemText
                ]}
              >
                {getActionIcon('digital-signature', isActiveRoute('digital-signature'))}
              </ThemedText>
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('digital-signature') && styles.activeMenuItemText
                ]}
              >
                Mi Firma Digital
              </ThemedText>
            </TouchableOpacity>
            )}

            {canSee('jerarquia', true, { checkRelease: false }) && (
            <TouchableOpacity
              style={[
                styles.menuItem,
                isActiveRoute('Jerarquia') && styles.activeMenuItem
              ]}
              onPress={handleJerarquiaPress}
            >
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('Jerarquia') && styles.activeMenuItemText
                ]}
              >
                {getActionIcon('jerarquia', isActiveRoute('Jerarquia'))}
              </ThemedText>
              <ThemedText
                style={[
                  styles.menuItemText,
                  isActiveRoute('Jerarquia') && styles.activeMenuItemText
                ]}
              >
                Jerarquía
              </ThemedText>
            </TouchableOpacity>
            )}

            {/* Mis puestos: abierto para todos los roles y tipos de usuario, con o sin marca (no depende de la liberación de módulos ni de la marca actual) */}
            {canSee('mis-puestos', true, { checkRelease: false }) && (
            <TouchableOpacity
              style={[styles.menuItem, isActiveRoute('MisPuestos') && styles.activeMenuItem]}
              onPress={handleMisPuestosPress}
            >
              <ThemedText style={[styles.menuItemText, isActiveRoute('MisPuestos') && styles.activeMenuItemText]}>
                {getActionIcon('mis-puestos', isActiveRoute('MisPuestos'))}
              </ThemedText>
              <ThemedText style={[styles.menuItemText, isActiveRoute('MisPuestos') && styles.activeMenuItemText]}>
                Mis puestos
              </ThemedText>
            </TouchableOpacity>
            )}

            {/* AQUÍ DEBE IR EL ENLACE AL MÓDULO DE VISIBILIDAD DE MÓDULOS */}

            {canSee('module-visibility', isUserSuperAdmin, { checkRelease: false }) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('ModuleVisibility') && styles.activeMenuItem
                ]}
                onPress={handleModuleVisibilityPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ModuleVisibility') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('module-visibility', isActiveRoute('ModuleVisibility'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ModuleVisibility') && styles.activeMenuItemText
                  ]}
                >
                  Visibilidad de módulos
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('super-admins', isUserSuperAdmin, { checkRelease: false }) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('SuperAdmins') && styles.activeMenuItem
                ]}
                onPress={handleSuperAdminsPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('SuperAdmins') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('super-admins', isActiveRoute('SuperAdmins'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('SuperAdmins') && styles.activeMenuItemText
                  ]}
                >
                  Super admins
                </ThemedText>
              </TouchableOpacity>
            )}

            <ThemedView style={styles.menuSeparator} />

            {canSee('acta-entrega-productos', releaseAction('acta-entrega-productos') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO']) && hasPermissionRole(['ADMINISTRATIVO', 'SUPERVISOR']) && hasPermissionDivision(['Aseo y Limpieza', 'Administrativos'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('ActaEntregaProductos') && styles.activeMenuItem
                ]}
                onPress={handleActaEntregaProductosPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ActaEntregaProductos') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('acta-entrega-productos', isActiveRoute('ActaEntregaProductos'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ActaEntregaProductos') && styles.activeMenuItemText
                  ]}
                >
                  Acta de entrega de productos
                </ThemedText>
              </TouchableOpacity>
            )}

            {/* Actividades no se oculta sin turno activo: la pantalla avisa que hay que marcar el ingreso y lleva a ese módulo. */}
            {canSee('activities', releaseAction('activities')) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('Activities') && styles.activeMenuItem
                ]}
                onPress={handleActivitiesPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Activities') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('activities', isActiveRoute('Activities'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Activities') && styles.activeMenuItemText
                  ]}
                >
                  Actividades
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('physical-minute-agenda', releaseAction('physical-minute-agenda') && hasCurrentMarca) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('PhysicalMinuteAgenda') && styles.activeMenuItem
                ]}
                onPress={handlePhysicalMinuteAgendaPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('PhysicalMinuteAgenda') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('physical-minute-agenda', isActiveRoute('PhysicalMinuteAgenda'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('PhysicalMinuteAgenda') && styles.activeMenuItemText
                  ]}
                >
                  Agenda minuta
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('opening-closing-position', releaseAction('opening-closing-position') && hasCurrentMarca) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('OpeningClosingPosition') && styles.activeMenuItem
                ]}
                onPress={handleOpeningClosingPositionPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('OpeningClosingPosition') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('opening-closing-position', isActiveRoute('OpeningClosingPosition'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('OpeningClosingPosition') && styles.activeMenuItemText
                  ]}
                >
                  Apertura-Cierre de Puesto
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('apreciacion-vulnerabilidad', releaseAction('apreciacion-vulnerabilidad') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO']) && hasPermissionRole(['ADMINISTRATIVO', 'SUPERVISOR']) && hasPermissionDivision(['Administrativos', 'Seguridad'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('ApreciacionVulnerabilidad') && styles.activeMenuItem
                ]}
                onPress={handleApreciacionVulnerabilidadPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ApreciacionVulnerabilidad') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('apreciacion-vulnerabilidad', isActiveRoute('ApreciacionVulnerabilidad'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ApreciacionVulnerabilidad') && styles.activeMenuItemText
                  ]}
                >
                  Apreciación de vulnerabilidad
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('traslado-plazas', releaseAction('traslado-plazas') && hasCurrentMarca) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('TrasladoPlazas') && styles.activeMenuItem
                ]}
                onPress={handleTrasladoPlazasPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('TrasladoPlazas') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('traslado-plazas', isActiveRoute('TrasladoPlazas'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('TrasladoPlazas') && styles.activeMenuItemText
                  ]}
                >
                  Archivos de acciones
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('notes', releaseAction('notes') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('Notes') && styles.activeMenuItem
                ]}
                onPress={handleNotesPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Notes') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('notes', isActiveRoute('Notes'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Notes') && styles.activeMenuItemText
                  ]}
                >
                  Bitácora de Novedades
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('checklist-supervision', releaseAction('checklist-supervision') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO']) && hasPermissionRole(['SUPERVISOR', 'ADMINISTRATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('ChecklistSupervision') && styles.activeMenuItem
                ]}
                onPress={handleChecklistSupervisionPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ChecklistSupervision') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('checklist-supervision', isActiveRoute('ChecklistSupervision'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ChecklistSupervision') && styles.activeMenuItemText
                  ]}
                >
                  Checklist de Supervisión
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('attendance-control', releaseAction('attendance-control') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO']) && hasPermissionRole(['ADMINISTRATIVO', 'SUPERVISOR']) && hasPermissionDivision(['Administrativos', 'Seguridad', 'Aseo y Limpieza'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('AttendanceControl') && styles.activeMenuItem
                ]}
                onPress={handleAttendanceControlPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('AttendanceControl') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('attendance-control', isActiveRoute('AttendanceControl'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('AttendanceControl') && styles.activeMenuItemText
                  ]}
                >
                  Control de Asistencia
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('job-manuals', releaseAction('job-manuals') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('JobManuals') && styles.activeMenuItem
                ]}
                onPress={handleJobManualsPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('JobManuals') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('job-manuals', isActiveRoute('JobManuals'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('JobManuals') && styles.activeMenuItemText
                  ]}
                >
                  Documentos
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('documentos-entregados', releaseAction('documentos-entregados') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('DocumentosEntregados') && styles.activeMenuItem
                ]}
                onPress={handleDocumentosEntregadosPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('DocumentosEntregados') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('documentos-entregados', isActiveRoute('DocumentosEntregados'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('DocumentosEntregados') && styles.activeMenuItemText
                  ]}
                >
                  Documentos entregados
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('surveys', releaseAction('surveys') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO']) && hasPermissionRole(['SUPERVISOR', 'ADMINISTRATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('SatisfactionSurveys') && styles.activeMenuItem
                ]}
                onPress={handleSurveysPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('SatisfactionSurveys') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('surveys', isActiveRoute('SatisfactionSurveys'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('SatisfactionSurveys') && styles.activeMenuItemText
                  ]}
                >
                  Encuestas de Satisfacción
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('entrega-puestos', releaseAction('entrega-puestos') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO']) && hasMarcaEntradaSinSalida(), { extra: hasMarcaEntradaSinSalida() }) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('EntregaPuestos') && styles.activeMenuItem
                ]}
                onPress={handleEntregaPuestosPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('EntregaPuestos') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('entrega-puestos', isActiveRoute('EntregaPuestos'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('EntregaPuestos') && styles.activeMenuItemText
                  ]}
                >
                  Entrega de Puestos
                </ThemedText>
              </TouchableOpacity>
            )}


            {/* Estamos aquí */}
            {canSee('mantenimiento-equipo', releaseAction('mantenimiento-equipo') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('MantenimientoEquipo') && styles.activeMenuItem
                ]}
                onPress={handleMantenimientoEquipoPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('MantenimientoEquipo') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('mantenimiento-equipo', isActiveRoute('MantenimientoEquipo'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('MantenimientoEquipo') && styles.activeMenuItemText
                  ]}
                >
                  Equipo del puesto
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('staffEvaluations', releaseAction('staffEvaluations') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO']) && hasPermissionRole(['ADMINISTRATIVO', 'SUPERVISOR'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('StaffEvaluations') && styles.activeMenuItem
                ]}
                onPress={handleEvaluationsPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('StaffEvaluations') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('staffEvaluations', isActiveRoute('StaffEvaluations'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('StaffEvaluations') && styles.activeMenuItemText
                  ]}
                >
                  Evaluación de personal
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('incidents', releaseAction('incidents') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('Incidents') && styles.activeMenuItem
                ]}
                onPress={handleIncidentsPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Incidents') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('incidents', isActiveRoute('Incidents'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Incidents') && styles.activeMenuItemText
                  ]}
                >
                  Incidentes
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('llaves', releaseAction('llaves') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('Llaves') && styles.activeMenuItem
                ]}
                onPress={handleLlavesPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Llaves') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('llaves', isActiveRoute('Llaves'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Llaves') && styles.activeMenuItemText
                  ]}
                >
                  Llaves
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('complaints-master', releaseAction('complaints-master') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('ComplaintsMaster') && styles.activeMenuItem
                ]}
                onPress={handleComplaintsMasterPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ComplaintsMaster') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('complaints-master', isActiveRoute('ComplaintsMaster'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('ComplaintsMaster') && styles.activeMenuItemText
                  ]}
                >
                  Maestro de Quejas y reclamos
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('mutuos-acuerdos', releaseAction('mutuos-acuerdos')) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('MutuosAcuerdos') && styles.activeMenuItem
                ]}
                onPress={handleMutuosAcuerdosPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('MutuosAcuerdos') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('mutuos-acuerdos', isActiveRoute('MutuosAcuerdos'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('MutuosAcuerdos') && styles.activeMenuItemText
                  ]}
                >
                  Mutuos acuerdos
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('nomencladores', isUserSuperAdmin, { checkRelease: false }) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('Nomencladores') && styles.activeMenuItem
                ]}
                onPress={handleNomencladoresPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Nomencladores') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('nomencladores', isActiveRoute('Nomencladores'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Nomencladores') && styles.activeMenuItemText
                  ]}
                >
                  Nomencladores
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('voice-notes', releaseAction('voice-notes') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('VoiceNotes') && styles.activeMenuItem
                ]}
                onPress={handleVoiceNotesPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('VoiceNotes') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('voice-notes', isActiveRoute('VoiceNotes'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('VoiceNotes') && styles.activeMenuItemText
                  ]}
                >
                  Notas de Voz
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('non-conforming-product', releaseAction('non-conforming-product') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('NonConformingProduct') && styles.activeMenuItem
                ]}
                onPress={handleNonConformingProductPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('NonConformingProduct') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('non-conforming-product', isActiveRoute('NonConformingProduct'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('NonConformingProduct') && styles.activeMenuItemText
                  ]}
                >
                  Producto no conforme
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('trainings', releaseAction('trainings') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO']) && hasPermissionRole(['ADMINISTRATIVO', 'SUPERVISOR'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('Trainings') && styles.activeMenuItem
                ]}
                onPress={handleTrainingsPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Trainings') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('trainings', isActiveRoute('Trainings'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Trainings') && styles.activeMenuItemText
                  ]}
                >
                  Registro de Capacitaciones
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('induction-tour-record', releaseAction('induction-tour-record') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO']) && hasPermissionRole(['ADMINISTRATIVO', 'SUPERVISOR'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('InductionTourRecord') && styles.activeMenuItem
                ]}
                onPress={handleInductionTourRecordPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('InductionTourRecord') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('induction-tour-record', isActiveRoute('InductionTourRecord'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('InductionTourRecord') && styles.activeMenuItemText
                  ]}
                >
                  Registro de Induc. y Recorrd.
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('visitors', releaseAction('visitors') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO']) && hasPermissionDivision(['Administrativos', 'Seguridad'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('Visitors') && styles.activeMenuItem
                ]}
                onPress={handleVisitorsPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Visitors') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('visitors', isActiveRoute('Visitors'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Visitors') && styles.activeMenuItemText
                  ]}
                >
                  Registro de personas
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('reportes', releaseAction('reportes') && hasCurrentMarca && (hasPermissionRole(['ADMINISTRATIVO']))) && (
              <TouchableOpacity
                style={[styles.menuItem, isActiveRoute('Reportes') && styles.activeMenuItem]}
                onPress={handleReportesPress}
              >
                <ThemedText
                  style={[styles.menuItemText, isActiveRoute('Reportes') && styles.activeMenuItemText]}
                >
                  {getActionIcon('reportes', isActiveRoute('Reportes'))}
                </ThemedText>
                <ThemedText
                  style={[styles.menuItemText, isActiveRoute('Reportes') && styles.activeMenuItemText]}
                >
                  Reportes
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('corporate-vehicles', releaseAction('corporate-vehicles') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO']) && hasPermissionDivision(['Administrativos', 'Seguridad'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('CorporateVehicles') && styles.activeMenuItem
                ]}
                onPress={handleCorporateVehiclesPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('CorporateVehicles') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('corporate-vehicles', isActiveRoute('CorporateVehicles'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('CorporateVehicles') && styles.activeMenuItemText
                  ]}
                >
                  Registro de vehículos
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('general-induction-register', releaseAction('general-induction-register') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO']) && hasPermissionRole(['ADMINISTRATIVO', 'SUPERVISOR'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('GeneralInductionRegister') && styles.activeMenuItem
                ]}
                onPress={handleGeneralInductionRegisterPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('GeneralInductionRegister') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('general-induction-register', isActiveRoute('GeneralInductionRegister'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('GeneralInductionRegister') && styles.activeMenuItemText
                  ]}
                >
                  Registro Inducción General
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('bitacora-vehiculos-detenidos', releaseAction('bitacora-vehiculos-detenidos') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO']) && hasPermissionDivision(['Seguridad', 'Administrativos'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('BitacoraVehiculosDetenidos') && styles.activeMenuItem
                ]}
                onPress={handleBitacoraVehiculosDetenidosPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('BitacoraVehiculosDetenidos') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('bitacora-vehiculos-detenidos', isActiveRoute('BitacoraVehiculosDetenidos'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('BitacoraVehiculosDetenidos') && styles.activeMenuItemText
                  ]}
                >
                  Revisión de vehículos
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('permit-request', releaseAction('permit-request')) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('PermitRequest') && styles.activeMenuItem
                ]}
                onPress={handlePermitRequestPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('PermitRequest') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('permit-request', isActiveRoute('PermitRequest'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('PermitRequest') && styles.activeMenuItemText
                  ]}
                >
                  Solicitud de permiso
                </ThemedText>
              </TouchableOpacity>
            )}

            {/* Solicitud de vacaciones: solo con internet y visible sin turno activo (solo depende de que el módulo esté liberado). */}
            {canSee('vacation-request', releaseAction('vacation-request')) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('VacationRequest') && styles.activeMenuItem
                ]}
                onPress={handleVacationRequestPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('VacationRequest') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('vacation-request', isActiveRoute('VacationRequest'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('VacationRequest') && styles.activeMenuItemText
                  ]}
                >
                  Solicitud de vacaciones
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('lunch-time', releaseAction('lunch-time') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('lunch-time') && styles.activeMenuItem
                ]}
                onPress={handleLunchTimePress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('lunch-time') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('lunch-time', isActiveRoute('lunch-time'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('lunch-time') && styles.activeMenuItemText
                  ]}
                >
                  Tiempo de alimentación
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('puesto-ubicacion', releaseAction('puesto-ubicacion') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO']) && hasPermissionRole(['ADMINISTRATIVO', 'SUPERVISOR'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('PuestoUbicacion') && styles.activeMenuItem
                ]}
                onPress={handlePuestoUbicacionPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('PuestoUbicacion') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('puesto-ubicacion', isActiveRoute('PuestoUbicacion'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('PuestoUbicacion') && styles.activeMenuItemText
                  ]}
                >
                  Ubicación del puesto
                </ThemedText>
              </TouchableOpacity>
            )}

            {canSee('vehicles', releaseAction('vehicles') && hasCurrentMarca && hasActiveCurrentMarca(['OPERATIVO','SUPERVISOR', 'ADMINISTRATIVO']) && hasPermissionDivision(['Seguridad', 'Administrativos'])) && (
              <TouchableOpacity
                style={[
                  styles.menuItem,
                  isActiveRoute('Vehicles') && styles.activeMenuItem
                ]}
                onPress={handleVehiclesPress}
              >
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Vehicles') && styles.activeMenuItemText
                  ]}
                >
                  {getActionIcon('vehicles', isActiveRoute('Vehicles'))}
                </ThemedText>
                <ThemedText
                  style={[
                    styles.menuItemText,
                    isActiveRoute('Vehicles') && styles.activeMenuItemText
                  ]}
                >
                  Visitas de Vehículos
                </ThemedText>
              </TouchableOpacity>
            )}

            {!releaseAction('home') && !hasCurrentMarca && (
              <ThemedView style={styles.warningContainer}>
                <ThemedText
                  style={[
                    styles.warningText,
                  ]}
                >
                  {getActionIcon('warning', false)}
                  Si desea ver las opciones de este menú, debes estar en un turno activo.
                </ThemedText>
              </ThemedView>
            )}

            {false && (
              <ThemedView style={styles.collapsibleSection}>
                {/* Configuraciones Section */}
                <TouchableOpacity
                  style={styles.sectionHeader}
                  onPress={() => toggleSection('configuraciones')}
                >
                  <ThemedText style={styles.sectionHeaderText}>Configuraciones</ThemedText>
                  <ThemedText style={styles.sectionArrow}>
                    {expandedSections['configuraciones'] ? '▼' : '▶'}
                  </ThemedText>
                </TouchableOpacity>

                {/*expandedSections['configuraciones'] && (
                <ThemedView style={styles.sectionContent}>
                  <TouchableOpacity 
                    style={[
                      styles.subMenuItem,
                      isActiveRoute('roles') && styles.activeSubMenuItem
                    ]} 
                    onPress={handleRolesPress}
                  >
                    <ThemedText 
                      style={[
                        styles.subMenuItemText,
                        isActiveRoute('roles') && styles.activeSubMenuItemText
                      ]}
                    >
                      Roles
                    </ThemedText>
                  </TouchableOpacity>
                  <TouchableOpacity 
                    style={[
                      styles.subMenuItem,
                      isActiveRoute('rules') && styles.activeSubMenuItem
                    ]} 
                    onPress={handleRulesPress}
                  >
                    <ThemedText 
                      style={[
                        styles.subMenuItemText,
                        isActiveRoute('rules') && styles.activeSubMenuItemText
                      ]}
                    >
                      Reglas
                    </ThemedText>
                  </TouchableOpacity>
                </ThemedView>
              )*/}
              </ThemedView>
            )}
          </ScrollView>

          {/* Logout Section at Bottom */}
          <ThemedView style={[styles.logoutSection, { paddingBottom: LOGOUT_SECTION_PADDING + insets.bottom }]}>
            <TouchableOpacity style={styles.logoutButton} onPress={handleLogout}>
              <ThemedText style={styles.logoutButtonText}>{getActionIcon('logout', false)} Cerrar Sesión</ThemedText>
            </TouchableOpacity>
          </ThemedView>
        </ThemedView>
      </Animated.View>

      {/* Logout Loading Modal */}
      <Modal
        visible={isLoggingOut}
        transparent={true}
        animationType="fade"
      >
        <ThemedView style={styles.loadingOverlay}>
          <ThemedView style={styles.loadingContainer}>
            <ActivityIndicator size="large" color="#007AFF" />
            <ThemedText style={styles.loadingText}>
              Cerrando sesión...
            </ThemedText>
          </ThemedView>
        </ThemedView>
      </Modal>
    </>
  );
}

const LOGOUT_SECTION_PADDING = 20;

const styles = StyleSheet.create({
  overlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    zIndex: 999,
  },
  menuContainer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    width: MENU_WIDTH,
    zIndex: 1000,
  },
  menu: {
    flex: 1,
    paddingTop: 50, // Account for status bar
  },
  headerSection: {
    padding: 20,
    borderBottomWidth: 1,
    borderBottomColor: '#E0E0E0',
  },
  appTitle: {
    fontSize: 24,
    fontWeight: 'bold',
    marginBottom: 16,
  },
  userInfo: {
    gap: 4,
  },
  userName: {
    fontSize: 18,
    fontWeight: '600',
  },
  userEmail: {
    fontSize: 14,
    opacity: 0.7,
  },
  menuOptions: {
    flex: 1,
  },
  menuOptionsContent: {
    paddingTop: 20,
    paddingBottom: 20,
  },
  menuItem: {
    display: 'flex',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  menuItemText: {
    fontSize: 16,
    fontWeight: '500',
  },
  menuSeparator: {
    height: 1,
    backgroundColor: '#E0E0E0',
    marginVertical: 8,
    marginHorizontal: 20,
  },
  collapsibleSection: {
    marginTop: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingVertical: 16,
    borderBottomWidth: 1
  },
  sectionHeaderText: {
    fontSize: 16,
    fontWeight: '600',
  },
  sectionArrow: {
    fontSize: 14,
    color: '#666666',
  },
  sectionContent: {

  },
  subMenuItem: {
    paddingHorizontal: 40,
    paddingVertical: 12,
    borderBottomWidth: 1
  },
  subMenuItemText: {
    fontSize: 15,
    fontWeight: '400',
  },
  activeMenuItem: {
    backgroundColor: '#E3F2FD',
    borderLeftWidth: 4,
    borderLeftColor: '#007AFF',
  },
  activeMenuItemText: {
    color: '#007AFF',
    fontWeight: '600',
  },
  activeSubMenuItem: {
    backgroundColor: '#E8F4FD',
    borderLeftWidth: 4,
    borderLeftColor: '#007AFF',
  },
  activeSubMenuItemText: {
    color: '#007AFF',
    fontWeight: '500',
  },
  logoutSection: {
    padding: LOGOUT_SECTION_PADDING,
    borderTopWidth: 1,
    borderTopColor: '#E0E0E0',
  },
  logoutButton: {
    backgroundColor: '#FF3B30',
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 8,
    alignItems: 'center',
  },
  logoutButtonText: {
    color: '#ffffff',
    fontSize: 16,
    fontWeight: '600',
  },
  loadingOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.5)',
    justifyContent: 'center',
    alignItems: 'center',
  },
  loadingContainer: {
    backgroundColor: '#ffffff',
    padding: 30,
    borderRadius: 12,
    alignItems: 'center',
    minWidth: 200,
    shadowColor: '#000',
    shadowOffset: {
      width: 0,
      height: 2,
    },
    shadowOpacity: 0.25,
    shadowRadius: 3.84,
    elevation: 5,
  },
  loadingText: {
    marginTop: 16,
    fontSize: 16,
    fontWeight: '500',
    color: '#333333',
    textAlign: 'center',
  },
  warningContainer: {
    margin: 10,
    padding: 20,
    borderRadius: 8,
    backgroundColor: '#FFF3CD',
    borderWidth: 1,
    borderColor: '#FFEEBA',
  },
  warningText: {
    fontSize: 16,
    color: '#FF3B30',
    textAlign: 'center',
    lineHeight: 24,
  },
});
