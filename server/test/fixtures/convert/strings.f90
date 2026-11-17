! CHARACTER handling: fixed length, padding, intrinsics
program strings
  implicit none
  character(len=10) :: a, b
  character(len=3) :: short
  integer :: i
  a = 'hello'
  b = 'hello     '
  short = 'abcdef'
  print *, '[', a, ']', '[', short, ']'
  print *, len(a), len_trim(a), a == b, a == 'hello', trim(a) // '!'
  print *, '[', adjustl('   pad'), ']', index('fortran', 'tra'), index('fortran', 'z')
  print *, achar(65), iachar('a'), repeat('ab', 3), 'it''s', "say ""hi"""
  do i = 1, 3
    print '(a, i0, a)', 'item ', i, '.'
  end do
  print '(a10, "|", a3, "|", a)', 'right', 'truncated', 'x'
end program
