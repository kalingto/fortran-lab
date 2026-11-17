C     DAMPED HARMONIC OSCILLATOR -- FORTRAN 77, FIXED FORM
C     COMPILE: GFORTRAN -STD=LEGACY  (.F FILE, FIXED FORM)
C
C     X'' + C X' + K X = 0,   X(0) = 1, V(0) = 0
C
C     SAME METHOD AS THE FORTRAN 90 PRESET (SEMI-IMPLICIT EULER),
C     SO BOTH PRINT THE SAME NUMBERS.
C
C     PUNCHED-CARD LAYOUT:
C       COL 1      C OR * MAKES A COMMENT CARD
C       COL 1-5    STATEMENT LABEL (E.G. 10, 100)
C       COL 6      ANY CHARACTER CONTINUES THE PREVIOUS CARD
C       COL 7-72   FORTRAN STATEMENT
C       COL 73-80  IGNORED (CARD SEQUENCE NUMBERS)
C
C     OUTPUT COLUMNS: T X V
C     ------------------------------------------------------------
      PROGRAM OSC77
      DOUBLE PRECISION X, V, T, DT, K, C, A
      INTEGER I
C     ---- PARAMETERS YOU CAN EDIT -------------------------------
      K  = 4.0D0
      C  = 0.3D0
      DT = 0.05D0
C     ------------------------------------------------------------
      X = 1.0D0
      V = 0.0D0
      T = 0.0D0
      WRITE(*,'(A)') '# t x v'
      DO 10 I = 0, 400
         WRITE(*,100) T, X, V
         A = -K*X
     &       - C*V
         V = V + A*DT
         X = X + V*DT
         T = T + DT
   10 CONTINUE
  100 FORMAT(1P,3E14.6)
      END
