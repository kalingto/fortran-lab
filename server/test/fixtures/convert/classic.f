C     CLASSIC FORTRAN 77: IMPLICIT TYPING, LABELS, FORMATS, CHARACTER*N
      PROGRAM CLASSIC
      IMPLICIT DOUBLE PRECISION (A-H, O-Z)
      PARAMETER (NMAX = 5, PI = 3.14159265358979D0)
      DIMENSION X(NMAX), IFLAG(3)
      CHARACTER*8 NAME
      CHARACTER TITLE*12
      NAME = 'ORBIT'
      TITLE = 'RUN ' // NAME
      WRITE(*,'(A,A,I3)') TITLE, '|', LEN(TITLE)
      DO 10 I = 1, NMAX
         X(I) = SIN(PI * I / NMAX)
   10 CONTINUE
      WRITE(*,100) (I, X(I), I = 1, NMAX)
  100 FORMAT(' I=', I2, ' X=', F9.5)
      WRITE(*,110) X
  110 FORMAT(3(1X, 1PE12.4))
      TOTAL = 0.0D0
      DO 20 I = 1, NMAX
      DO 20 J = 1, I
         TOTAL = TOTAL + X(I) * X(J)
   20 CONTINUE
      WRITE(*,*) 'TOTAL', TOTAL
      DO 30 K = 1, 3
         IFLAG(K) = 0
         IF (MOD(K, 2) .EQ. 1) IFLAG(K) = 1
   30 CONTINUE
      WRITE(*,'(3I4)') IFLAG
      N = 0
   40 CONTINUE
      IF (X(1) .GT. 0.0D0 .AND. N .LT. 3) THEN
         N = N + 1
      ENDIF
      WRITE(*,'(A, I1)') 'N=', N
      IF (N .NE. 1) STOP 'UNEXPECTED'
      R = 7 / 2
      WRITE(*,'(F6.2, 2X, L1, L3)') R, R .GT. 3.0D0,
     &      .NOT. (R .GT. 3.0D0)
      STOP 4
      END
