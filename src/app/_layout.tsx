import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useMemo } from 'react';
import { ActivityIndicator, Text, View } from 'react-native';

import { LoginScreen } from '@/components/auth/login-screen';
import { AuthProvider, useAuth } from '@/context/auth-context';
import { RecoveryDataProvider } from '@/context/recovery-data-context';
import { SyncProvider } from '@/context/sync-context';
import { AppThemeProvider, createThemedStyles, useAppTheme } from '@/context/theme-context';

SplashScreen.preventAutoHideAsync();

function AuthGate() {
  const { session, isLoading, isDemoMode } = useAuth();
  const { colors } = useAppTheme();
  const styles = useStyles();

  if (isLoading) {
    return (
      <View style={styles.loadingScreen}>
        <ActivityIndicator size="large" color={colors.recoveryGreen} />
        <Text style={styles.loadingText}>Sitzung wird geprüft…</Text>
      </View>
    );
  }

  if (!session && !isDemoMode) {
    return <LoginScreen />;
  }

  return (
    <Stack
      screenOptions={{
        headerShown: false,
        contentStyle: { backgroundColor: colors.background },
      }}>
      <Stack.Screen name="(tabs)" />
      <Stack.Screen
        name="settings"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="activity/[id]"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="strength/new"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="strength/[id]"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="strength/exercises"
        options={{
          animation: 'slide_from_right',
        }}
      />
      <Stack.Screen
        name="strength/templates"
        options={{
          animation: 'slide_from_right',
        }}
      />
    </Stack>
  );
}

function ThemedAppShell() {
  const { colors, isDark } = useAppTheme();

  const navigationTheme = useMemo(() => {
    const baseTheme = isDark ? DarkTheme : DefaultTheme;
    return {
      ...baseTheme,
      colors: {
        ...baseTheme.colors,
        primary: colors.recoveryGreen,
        background: colors.background,
        card: colors.surface,
        text: colors.textPrimary,
        border: colors.border,
        notification: colors.recoveryGreen,
      },
    };
  }, [colors, isDark]);

  return (
    <ThemeProvider value={navigationTheme}>
      <AuthProvider>
        <SyncProvider>
          <RecoveryDataProvider>
            <StatusBar style={isDark ? 'light' : 'dark'} />
            <AuthGate />
          </RecoveryDataProvider>
        </SyncProvider>
      </AuthProvider>
    </ThemeProvider>
  );
}

export default function RootLayout() {
  useEffect(() => {
    SplashScreen.hideAsync();
  }, []);

  return (
    <AppThemeProvider>
      <ThemedAppShell />
    </AppThemeProvider>
  );
}

const useStyles = createThemedStyles((FitnessColors) => ({
  loadingScreen: {
    flex: 1,
    backgroundColor: FitnessColors.background,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
  },
  loadingText: {
    fontSize: 13,
    color: FitnessColors.textSecondary,
    fontWeight: '600',
  },
}));
