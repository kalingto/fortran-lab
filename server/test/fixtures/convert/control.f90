! Loops, conditions, loop variables after loops, logical operators
program control
  implicit none
  integer :: i, j, total
  logical :: p, q
  total = 0
  do i = 1, 10
    if (mod(i, 3) == 0) cycle
    if (i > 8) exit
    total = total + i
  end do
  print *, i, total
  do i = 10, 1, -4
  end do
  print *, i
  do j = 3, 1
  end do
  print *, j
  i = 0
  do while (i ** 2 < 50)
    i = i + 1
  end do
  print *, i
  j = 0
  do
    j = j + 2
    if (j >= 7) exit
  end do
  print *, j
  p = .true.
  q = .false.
  print *, p .and. q, p .or. q, .not. p, p .eqv. q, p .neqv. q, (i > 3) .and. .not. q
  if (i > 100) then
    print *, 'big'
  else if (i > 5) then
    print *, 'medium', i
  else
    print *, 'small'
  end if
  total = 0
  do i = 1, 3
    do j = i, 3
      total = total + i * j
    end do
  end do
  print *, total, i, j
  stop 3
end program
