program f
  implicit none
  integer, parameter :: dp = kind(1.0d0)
  real(dp) :: v(18)
  integer :: i
  v = [0.0_dp, 1.0_dp, -2.5_dp, 0.1_dp, 123.456_dp, 1.0e-3_dp, -1.0e-3_dp, 1.0e16_dp, 9.99e15_dp, &
       6.02214076e23_dp, -1.6e-19_dp, 0.5_dp, 0.099999_dp, 3.141592653589793_dp, 1.0e100_dp, 2.5e-101_dp, &
       -0.0_dp, 99999.5_dp]
  do i = 1, size(v)
    print *, v(i)
    print '(es14.6)', v(i)
    print '(1p,e14.6)', v(i)
    print '(e14.6)', v(i)
    print '(e12.4e3)', v(i)
    print '(f12.4)', v(i)
    print '(g14.6)', v(i)
    print '(d15.7)', v(i)
  end do
  print *, 1, -42, 1234567890
  print '(i5, i5.3, i3)', 7, 7, 12345
  print *, 'abc', 1, 'def', 'g', .true., 2.0_dp
  print '(a, f8.3, a)', 'x = ', 1.5_dp, ' m'
  print '(3es12.4)', v(1:7)
  print '(2(i3, 1x), a)', 1, 2, 'end'
  print '(a, 3(1x, f6.2))', 'row', 1.0_dp, 2.0_dp, 3.0_dp
  print '(sp, f8.3, ss, f8.3)', 1.5_dp, 1.5_dp
  print '(i4 / i4)', 1, 2
  print '(5x, a, t3, a)', 'xyz', 'Q'
end program
